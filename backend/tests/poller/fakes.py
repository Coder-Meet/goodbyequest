"""Stand-ins for UW and Resend that answer the way the real services do, for the poller tests.

The shared `sent_emails` (tests/conftest.py) records each message and always accepts it. The poller's
guarantees depend on more than that: Resend's idempotency keys, its refusals, and answers that never
arrive. `FakeResend` plays all three under the real SDK; `FakeUw` plays the recorded ClassSchedules payloads at UW's real URLs through the real client.
"""

import copy
import enum
import json
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

import requests
import responses
from resend.http_client import HTTPClient

from tests.uw_recordings import UW_BASE_URL, load_recording

ClassList = list[dict[str, Any]]


def recorded_classes(recording: str, seats: Mapping[int, tuple[int, int]] | None = None) -> ClassList:
    """A recorded ClassSchedules body, with (enrolled, capacity) replaced for the class numbers in `seats`."""
    classes = copy.deepcopy(load_recording(recording))
    for item in classes:
        if item["classNumber"] in (seats or {}):
            item["enrolledStudents"], item["maxEnrollmentCapacity"] = seats[item["classNumber"]]
    return classes


class FakeUw:
    """UW OpenData for the real client: the course lists and class schedules a test hands it.

    `/v3/Courses/{term}/{subject}` is built from what the test offers (the recordings hold only the
    classes): the fields the client reads, as in tests/uw_client/fixtures. Anything not offered fails as
    a connection error, as when UW is down.
    """

    def __init__(self, mock: responses.RequestsMock):
        self.mock = mock
        self._listings: dict[tuple[str, str], dict[str, dict[str, Any]]] = {}

    def list_course(self, subject: str, catalog: str, term: str, course_id: str, offer_number: int = 1) -> None:
        listing = self._listings.setdefault((term, subject), {})
        listing[catalog] = {"courseId": course_id, "courseOfferNumber": offer_number, "termCode": term,
                            "subjectCode": subject, "catalogNumber": catalog}
        self.mock.upsert(responses.GET, f"{UW_BASE_URL}/v3/Courses/{term}/{subject}", json=list(listing.values()))

    def answer_classes(self, term: str, course_id: str, body: object = None, status: int = 200) -> None:
        self.mock.upsert(responses.GET, f"{UW_BASE_URL}/v3/ClassSchedules/{term}/{course_id}", json=body, status=status)

    def offer(self, subject: str, catalog: str, term: str, classes: ClassList, offer_number: int = 1) -> None:
        """UW lists SUBJECT CATALOG in `term`, and answers its class schedule with `classes`."""
        course_id = classes[0]["courseId"]
        self.list_course(subject, catalog, term, course_id, offer_number)
        self.answer_classes(term, course_id, classes)

    def requests_for(self, fragment: str) -> list[str]:
        return [call.request.url for call in self.mock.calls if fragment in call.request.url]


class _Plan(enum.Enum):
    LOSE_THE_ANSWER = "lose the answer"
    ANSWER_WITHOUT_A_BODY = "answer without a body"
    UNREACHABLE = "unreachable"


@dataclass(frozen=True)
class _Refusal:
    status: int
    kind: str
    message: str | None  # None: Resend's words quote the recipient


class FakeResend(HTTPClient):
    """Resend's send endpoint as the SDK's HTTP client meets it (`resend.default_http_client`).

    Every send goes through the real SDK: its Idempotency-Key header, its reading of Resend's answers,
    and its wrapping of a failed request as HttpClientError. A message is delivered once per idempotency
    key: the same key with the same message gets the first answer again, and with another message the
    API's 409 invalid_idempotent_request. What the next request meets can be planned:

        refuse(status, kind)    Resend answers with that error, and delivers nothing
        lose_the_answer()       Resend handles the request as usual, then the answer never arrives
                                (the SDK's read times out)
        answer_without_a_body() Resend handles the request as usual, then answers 200 with a null body
                                (the SDK raises NoContentError, which is not a ResendError)
        be_unreachable()        the request never reaches Resend
    """

    URL = "https://api.resend.com/emails"

    def __init__(self) -> None:
        self.delivered: list[dict[str, Any]] = []
        self.keys: list[str | None] = []  # the key of every request, delivered or not
        self._first: dict[str, tuple[dict[str, Any], dict[str, str]]] = {}
        self._plan: list[_Refusal | _Plan] = []

    def refuse(self, status: int, kind: str, times: int = 1, message: str | None = None) -> None:
        self._plan += [_Refusal(status, kind, message)] * times

    def lose_the_answer(self) -> None:
        self._plan.append(_Plan.LOSE_THE_ANSWER)

    def answer_without_a_body(self) -> None:
        self._plan.append(_Plan.ANSWER_WITHOUT_A_BODY)

    def be_unreachable(self) -> None:
        self._plan.append(_Plan.UNREACHABLE)

    def request(self, method: str, url: str, headers: Mapping[str, str],
                json: dict[str, object] | list[object] | None = None) -> tuple[bytes, int, Mapping[str, str]]:
        assert (method, url) == ("post", self.URL) and isinstance(json, dict)
        key = headers.get("Idempotency-Key")
        self.keys.append(key)
        plan = self._plan.pop(0) if self._plan else None
        if plan is _Plan.UNREACHABLE:
            raise requests.ConnectionError("Resend is unreachable")
        if isinstance(plan, _Refusal):
            message = plan.message or f"refused for {json['to'][0]} ({plan.kind})"
            return _answer(plan.status, {"statusCode": plan.status, "name": plan.kind, "message": message})
        status, body = self._handle(key, json)
        if plan is _Plan.LOSE_THE_ANSWER:
            raise requests.ReadTimeout("Read timed out. (read timeout=30)")
        return _answer(status, None if plan is _Plan.ANSWER_WITHOUT_A_BODY else body)

    def _handle(self, key: str | None, message: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        if key is not None and key in self._first:
            first, answer = self._first[key]
            if first != message:
                return 409, {"statusCode": 409, "name": "invalid_idempotent_request",
                             "message": "Same idempotency key used with a different request payload"}
            return 200, answer
        self.delivered.append(message)
        answer = {"id": f"fake-email-{len(self.delivered)}"}
        if key is not None:
            self._first[key] = (message, answer)
        return 200, answer


def _answer(status: int, body: dict[str, Any] | None) -> tuple[bytes, int, Mapping[str, str]]:
    return json.dumps(body).encode(), status, {"Content-Type": "application/json"}
