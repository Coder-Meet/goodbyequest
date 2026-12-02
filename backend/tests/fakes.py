"""Stand-ins for the paid services the app calls: the chat model, the embeddings model and Resend.

tests/conftest.py installs them as fixtures (`chat_model`, `fake_embeddings`,
`sent_emails`). Each one also records what the app asked of it, so a test can
check the request as well as the outcome.
"""

import hashlib
import math
import random
from collections.abc import Sequence
from typing import Any

from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.embeddings import Embeddings
from langchain_core.language_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from pydantic import Field

EMBEDDING_DIMENSIONS = 768  # text-embedding-005, the width of every vector column


# ── Chat model ─────────────────────────────────────────────────────
class ScriptedChatModel(BaseChatModel):
    """Answers with the scripted replies in order and records every prompt.

    Asked once more than it has replies, it fails the test rather than start
    over, so an agent that loops is caught. Tool binding is accepted and
    ignored, as the replies already say which tools to call.
    """

    replies: list[BaseMessage]
    prompts: list[list[BaseMessage]] = Field(default_factory=list)

    def _generate(self, messages: list[BaseMessage], stop: list[str] | None = None,
                  run_manager: CallbackManagerForLLMRun | None = None, **kwargs: Any) -> ChatResult:
        self.prompts.append(list(messages))
        if len(self.prompts) > len(self.replies):
            raise AssertionError(
                f"the chat model was asked {len(self.prompts)} times, but only {len(self.replies)} replies were scripted"
            )
        return ChatResult(generations=[ChatGeneration(message=self.replies[len(self.prompts) - 1])])

    def bind_tools(self, tools: Sequence[Any], **kwargs: Any) -> "ScriptedChatModel":
        return self

    @property
    def _llm_type(self) -> str:
        return "scripted"


def reply(content: str) -> AIMessage:
    """A final answer from the model."""
    return AIMessage(content=content)


def tool_call(name: str, args: dict[str, Any], call_id: str = "call_1") -> AIMessage:
    """A model turn that asks for one tool call."""
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": call_id, "type": "tool_call"}])


# ── Embeddings ─────────────────────────────────────────────────────
def fake_vector(text: str) -> list[float]:
    """A unit vector determined by `text` alone: equal texts match exactly, different ones barely."""
    seed = int.from_bytes(hashlib.sha256(text.encode("utf-8")).digest()[:8], "big")
    rng = random.Random(seed)
    values = [rng.gauss(0.0, 1.0) for _ in range(EMBEDDING_DIMENSIONS)]
    norm = math.sqrt(sum(value * value for value in values))
    return [value / norm for value in values]


class FakeEmbeddings(Embeddings):
    """Embeds with `fake_vector` and records every text it was given, in order."""

    def __init__(self) -> None:
        self.texts: list[str] = []

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        return [self.embed_query(text) for text in texts]

    def embed_query(self, text: str) -> list[float]:
        self.texts.append(text)
        return fake_vector(text)


# ── Email ──────────────────────────────────────────────────────────
class EmailRecorder:
    """Takes the place of `resend.Emails.send`: keeps each message and answers as Resend does."""

    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []

    def send(self, params: dict[str, Any], options: object = None) -> dict[str, str]:
        self.sent.append(params)
        return {"id": f"test-email-{len(self.sent)}"}
