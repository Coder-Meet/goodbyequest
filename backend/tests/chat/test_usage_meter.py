"""Usage accounting (B-38): every model call counted, by the model that answered it, thinking included.

The real agent graph runs on the shared scripted chat model, so the meter is
fed by LangChain's own callbacks, including a model called inside a tool.
"""

import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage

from coursematch.api import chat, usage
from coursematch.config.settings import Settings
from tests.chat.scripted_agent import reply
from tests.fakes import ScriptedChatModel

REPO_ROOT = Path(__file__).resolve().parents[2]


def test_thinking_tokens_are_billed_as_output():
    meter = usage.UsageMeter()
    meter.add_message(reply("x", input_tokens=1_000, output_tokens=40, reasoning=600, model="gemini-2.5-flash"))
    assert meter.by_model() == {"gemini-2.5-flash": usage.ModelUsage(1_000, 640, 1)}


def test_calls_are_counted_by_the_model_that_answered_each():
    meter = usage.UsageMeter()
    meter.add_message(reply("a", input_tokens=100, output_tokens=10, model="gemini-3.1-flash-lite"))
    meter.add_message(reply("b", input_tokens=200, output_tokens=20, model="gemini-2.5-flash-lite"))
    meter.add_message(reply("c", input_tokens=300, output_tokens=30, model="gemini-3.1-flash-lite"))
    meter.add_message(AIMessage(content="no usage reported"))

    assert meter.by_model() == {
        "gemini-3.1-flash-lite": usage.ModelUsage(400, 40, 2),
        "gemini-2.5-flash-lite": usage.ModelUsage(200, 20, 1),
        None: usage.ModelUsage(0, 0, 1),
    }
    assert meter.last_model == "gemini-3.1-flash-lite"


def test_counting_from_many_threads_loses_nothing():
    meter = usage.UsageMeter()

    def count() -> None:
        for _ in range(2_000):
            meter.add("gemini-3.1-flash-lite", 3, 1)

    workers = [threading.Thread(target=count) for _ in range(8)]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join()
    assert meter.by_model() == {"gemini-3.1-flash-lite": usage.ModelUsage(48_000, 16_000, 16_000)}


def test_every_model_call_of_a_real_run_is_metered_including_one_inside_a_tool(chat_model, monkeypatch):
    from coursematch.rag import agent, tools

    navigator = ScriptedChatModel(replies=[reply("Page 3", input_tokens=500, output_tokens=5, model="gemini-2.5-flash")])

    def walk_with_a_model(*args, **kwargs) -> str:
        return str(navigator.invoke("Which page?").content)  # no config passed: LangChain carries the callbacks

    chat_model(
        AIMessage(content="", tool_calls=[{"name": "get_walking_time", "id": "w1", "type": "tool_call",
                                           "args": {"from_building": "MC", "to_building": "DC"}}],
                  usage_metadata={"input_tokens": 4_000, "output_tokens": 25, "total_tokens": 4_025},
                  response_metadata={"model_name": "gemini-3.1-flash-lite"}),
        reply("About four minutes.", input_tokens=4_200, output_tokens=12, reasoning=300,
              model="gemini-3.1-flash-lite"),
    )
    monkeypatch.setattr(tools.get_walking_time, "func", walk_with_a_model)
    messages = [SystemMessage(content="[TERM CONTEXT] ..."), HumanMessage(content="MC to DC?")]

    turn = chat._run_turn(agent.build_agent(), messages, started_at=time.monotonic())

    assert (turn.status, turn.answer) == ("ok", "About four minutes.")
    assert turn.usage == {
        "gemini-3.1-flash-lite": usage.ModelUsage(8_200, 337, 2),
        "gemini-2.5-flash": usage.ModelUsage(500, 5, 1),
    }
    assert turn.model == "gemini-3.1-flash-lite"
    assert [(call.tool_name, call.status, call.snippet) for call in turn.tool_calls] == \
           [("get_walking_time", "complete", "Page 3")]


def test_an_agent_that_reports_usage_only_on_its_messages_is_read_from_them():
    state = {"messages": [HumanMessage(content="hi"), reply("Hello.", input_tokens=900, output_tokens=30, model=None)]}

    turn = chat._read_result(state, usage.UsageMeter())

    assert turn.usage == {None: usage.ModelUsage(900, 30, 1)}
    assert turn.model is None


def test_a_failed_tool_shows_no_output_to_the_student():
    from langchain_core.messages import ToolMessage

    state = {"messages": [
        ToolMessage(content="SELECT * FROM app_users failed at 10.1.2.3", name="sql_course_lookup",
                    tool_call_id="c1", status="error"),
        ToolMessage(content="CS 135: Designing Functional Programs", name="sql_course_lookup", tool_call_id="c2"),
        reply("CS 135 is an introduction."),
    ]}

    turn = chat._read_result(state, usage.UsageMeter())

    assert [call.model_dump() for call in turn.tool_calls] == [
        {"tool_name": "sql_course_lookup", "status": "error", "snippet": None},
        {"tool_name": "sql_course_lookup", "status": "complete", "snippet": "CS 135: Designing Functional Programs"},
    ]


MODEL_SETTINGS = sorted(
    name for name, spec in Settings.model_fields.items() if name.startswith("llm_") and spec.annotation is str
)


def test_the_model_settings_are_found():
    assert {"llm_fast", "llm_lite", "llm_stable", "llm_stable_lite", "llm_verifier"} <= set(MODEL_SETTINGS)


@pytest.mark.parametrize("field", MODEL_SETTINGS)
def test_every_model_the_settings_can_name_has_a_price(field):
    """A model without a row would be charged the highest rate; a new LLM_* model setting must come with its price."""
    assert getattr(Settings(), field) in usage.COST_RATES


def test_importing_chat_and_usage_loads_no_llm_library():
    """main imports chat at startup; the agent's libraries load only when the agent is built."""
    probe = (
        "import sys\n"
        f"sys.path.insert(0, {str(REPO_ROOT)!r})\n"
        "import coursematch.api.chat, coursematch.api.usage\n"
        "heavy = sorted({m.split('.')[0] for m in sys.modules} & {'langchain_core', 'langgraph', 'vertexai',"
        " 'langchain_google_vertexai', 'PyPDF2'})\n"
        "print(heavy)\n"
    )
    environment = {"PATH": "/usr/bin:/bin", "ENVIRONMENT": "test", "DEPLOYMENT_ROLE": "api",
                   "DATABASE_URL": "postgresql://probe:probe@127.0.0.1:9/probe", "PROJECT_ROOT": "/nonexistent",
                   "UW_API_KEY": "", "RESEND_API_KEY": "", "CLERK_ISSUER": "", "CLERK_PEM_PUBLIC_KEY": ""}
    result = subprocess.run([sys.executable, "-I", "-c", probe], capture_output=True, text=True, timeout=120,
                            env=environment, cwd="/", check=False)
    assert result.returncode == 0, result.stderr[-2_000:]
    assert result.stdout.strip().splitlines()[-1] == "[]"
