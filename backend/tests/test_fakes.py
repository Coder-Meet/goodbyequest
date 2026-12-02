"""The shared stand-ins for the chat model, the embeddings model and Resend do their job and reach nothing."""

import math

import pytest
from langchain_core.messages import AIMessage, ToolMessage
from sqlalchemy import Engine, text

from tests.app_harness import UnscriptedAgent
from tests.fakes import EMBEDDING_DIMENSIONS, fake_vector, reply, tool_call


# ── Email ──────────────────────────────────────────────────────────
def test_sent_emails_records_what_the_app_hands_to_resend(sent_emails):
    from coursematch.api.email_service import CourseOpeningAlert, EmailService

    alert = CourseOpeningAlert(student_name="Test Student", student_email="student@example.com",
                               course_code="CS 341", class_number=4012)
    result = EmailService().send_course_opening(alert)

    assert (result.success, result.resend_id) == (True, "test-email-1")
    [message] = sent_emails
    assert message["to"] == ["student@example.com"]
    assert "CS 341" in message["subject"] and "4012" in message["text"]


def test_without_the_recorder_the_app_sends_no_email():
    from coursematch.api.email_service import CourseOpeningAlert, EmailService

    alert = CourseOpeningAlert(student_name="Test Student", student_email="student@example.com",
                               course_code="CS 341", class_number=4012)
    assert EmailService().send_course_opening(alert).success is False  # no key in the safe environment


# ── Embeddings ─────────────────────────────────────────────────────
def test_fake_vectors_are_deterministic_unit_vectors_of_the_columns_width():
    quantum = fake_vector("quantum computing")
    assert len(quantum) == EMBEDDING_DIMENSIONS
    assert math.isclose(math.fsum(v * v for v in quantum), 1.0)
    assert quantum == fake_vector("quantum computing")
    similarity = math.fsum(a * b for a, b in zip(quantum, fake_vector("watercolour painting"), strict=True))
    assert abs(similarity) < 0.2


def test_fake_embeddings_stand_in_wherever_the_app_builds_its_client(fake_embeddings):
    from coursematch.pipeline import embedder
    from coursematch.rag import tools

    assert tools._get_embeddings() is fake_embeddings
    assert embedder._get_embeddings_client() is fake_embeddings
    assert list(tools._cached_embed("machine learning")) == fake_vector("machine learning")
    assert embedder._get_embeddings_client().embed_documents(["a", "b"]) == [fake_vector("a"), fake_vector("b")]
    assert fake_embeddings.texts == ["machine learning", "a", "b"]


@pytest.mark.parametrize("attempt", [1, 2])
def test_each_test_sees_only_the_texts_it_had_embedded(fake_embeddings, attempt):
    from coursematch.rag import tools

    tools._cached_embed("the same query in every test")
    assert fake_embeddings.texts == ["the same query in every test"]


# ── Chat model ─────────────────────────────────────────────────────
def test_the_scripted_model_answers_in_order_and_records_its_prompts(chat_model):
    from coursematch.rag import agent

    model = chat_model(reply("CS 135 has no prerequisites."))
    result = agent.build_agent().invoke({"messages": [("user", "What does CS 135 need?")]})

    assert result["messages"][-1].content == "CS 135 has no prerequisites."
    [prompt] = model.prompts
    assert prompt[-1].content == "What does CS 135 need?"
    assert prompt[0].type == "system"  # the real system prompt, then the question


def test_the_cached_agents_and_the_verifier_answer_from_the_script(chat_model, monkeypatch):
    # query() and the schedule assistant reach the agent through _get_agent's
    # cache, and the verifier through its own; both must be built anew.
    from coursematch.rag import agent

    stale_verifier = object()
    monkeypatch.setattr(agent, "_cached_agents", {"complex": UnscriptedAgent(), "simple": UnscriptedAgent()})
    monkeypatch.setattr(agent, "_verifier_llm", stale_verifier)

    model = chat_model(reply("From the script."))

    result = agent._get_agent("complex").invoke({"messages": [("user", "What does CS 135 need?")]})
    assert result["messages"][-1].content == "From the script."
    assert len(model.prompts) == 1
    assert agent._get_verifier_llm() is model


def test_a_model_asked_more_often_than_scripted_fails_the_test(chat_model):
    from coursematch.rag import agent

    chat_model(tool_call("get_walking_time", {"from_building": "MC", "to_building": "DC"}))
    with pytest.raises(AssertionError, match="only 1 replies were scripted"):
        agent.build_agent().invoke({"messages": [("user", "How far is MC from DC?")]})


def test_the_scripted_model_drives_the_real_tools_on_the_test_database(chat_model, fake_embeddings,
                                                                       app_database: Engine):
    # The model asks for a search; the real ToolNode runs the real tool, which
    # embeds the query with the fake and ranks the courses in PostgreSQL.
    from coursematch.rag import agent

    with app_database.begin() as conn:
        for course_id, title, about in [("CS 467", "Quantum Information Processing", "quantum computing"),
                                        ("FINE 100", "Studio Fundamentals", "watercolour painting")]:
            conn.execute(text("INSERT INTO courses (course_id, title, description, description_embedding)"
                              " VALUES (:id, :title, :about, CAST(:vector AS vector))"),
                         {"id": course_id, "title": title, "about": about, "vector": str(fake_vector(about))})
    model = chat_model(tool_call("vector_course_search", {"query": "quantum computing"}), reply("Take CS 467."))

    result = agent.build_agent().invoke({"messages": [("user", "Which course covers quantum computing?")]})

    [found] = [message for message in result["messages"] if isinstance(message, ToolMessage)]
    assert found.content.startswith("**CS 467** — Quantum Information Processing"), found.content
    assert fake_embeddings.texts == ["quantum computing"]
    assert isinstance(result["messages"][-1], AIMessage) and result["messages"][-1].content == "Take CS 467."
    assert len(model.prompts) == 2 and model.prompts[1][-1] == found
