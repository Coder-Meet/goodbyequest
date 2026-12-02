"""The seat-alert email: what it says, and how it is handed to Resend.

    alert = CourseOpeningAlert(student_name="Ada", student_email="ada@uwaterloo.ca", course_code="CS 341 LEC 1",
                               class_number=5607, term_label="Winter 2027",
                               seats=SeatCount(available=3, capacity=90), checked_at=now,
                               idempotency_key="watchlist-alert-12-3")
    result = get_email_service().send_course_opening(alert)

The watchlist poller is the only sender: no route takes an alert, an address or a link from a caller
(B-05). Every value that reaches the HTML is escaped, and the only links are fixed ones: Quest and the
app's watchlist page.

`send_course_opening` never raises. Its result says what happened:

    success=True                Resend accepted the message, or had already accepted one under the
                                same idempotency key (the retry of a send whose outcome was not learnt)
    failure=REJECTED            Resend refused this message (HTTP 400 or 422); sending it again cannot work
    failure=REFUSED             Resend did not take this request (429 rate limit, another 4xx); a later
                                attempt may work
    failure=UNCONFIRMED         no answer (timeout, network, a 200 without a body), Resend's own failure
                                (5xx), or another request under the key is in flight (409): it may have
                                been accepted, so a later attempt must reuse the key
    failure=SETUP               Resend refused our account, not this message: the API key or the
                                sending domain (401 or 403), or the account's daily or monthly quota (429)
    failure=NOT_CONFIGURED      no API key is set, so nothing was sent

Whether a later attempt may take a new idempotency key depends on every earlier attempt under the
current one, not on this answer alone, so the poller decides it (coursematch/api/watchlist_poller.py).

Neither the result nor anything logged here holds the student's address.
"""

import datetime as dt
import enum
import html
import re
from dataclasses import dataclass
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import resend
from pydantic import BaseModel, Field, field_validator
from resend.exceptions import ResendError

from coursematch.config.settings import settings

BRAND = "GoodbyeQuest"
SENDER = "GoodbyeQuest Alerts <watchlist@goodbyequest.com>"
REPLY_TO = "noreply@goodbyequest.com"
QUEST_URL = "https://quest.pecs.uwaterloo.ca"
MAX_NAME_LENGTH = 100
MAX_COURSE_LENGTH = 40  # a course id (up to 20) and its section label

try:
    WATERLOO_TIME: dt.tzinfo = ZoneInfo("America/Toronto")
except ZoneInfoNotFoundError:  # an image without time-zone data: say UTC rather than fail every alert
    WATERLOO_TIME = dt.UTC


def _shorten(value: object, limit: int) -> object:
    if not isinstance(value, str):
        return value
    value = value.strip()
    return value if len(value) <= limit else value[: limit - 1].rstrip() + "…"


class SeatCount(BaseModel):
    available: int = Field(ge=0)
    capacity: int = Field(gt=0)


class CourseOpeningAlert(BaseModel):
    """One seat-alert email. The poller fills every field; a sample (`is_test`) leaves out the seats."""

    student_name: str = Field(min_length=1, max_length=MAX_NAME_LENGTH)
    student_email: str
    course_code: str = Field(min_length=2, max_length=MAX_COURSE_LENGTH)
    class_number: int
    term_label: str | None = None
    seats: SeatCount | None = None
    checked_at: dt.datetime | None = None
    idempotency_key: str | None = Field(default=None, max_length=256)
    is_test: bool = False

    # Both are only shown: one too long for the email is shortened, never refused (B-32).
    @field_validator("student_name", mode="before")
    @classmethod
    def _fit_name(cls, value: object) -> object:
        return _shorten(value, MAX_NAME_LENGTH)

    @field_validator("course_code", mode="before")
    @classmethod
    def _fit_course(cls, value: object) -> object:
        return _shorten(value, MAX_COURSE_LENGTH)


class SendFailure(enum.StrEnum):
    REJECTED = "rejected"
    REFUSED = "refused"
    UNCONFIRMED = "unconfirmed"
    SETUP = "setup"
    NOT_CONFIGURED = "not_configured"

    @property
    def not_taken(self) -> bool:
        """Resend answered this request, and did not take it."""
        return self in (SendFailure.REFUSED, SendFailure.SETUP)


class AlertResponse(BaseModel):
    success: bool
    message: str
    resend_id: str | None = None
    failure: SendFailure | None = None


# ── Content ────────────────────────────────────────────────────────
def format_check_time(moment: dt.datetime) -> str:
    """Waterloo's local time, e.g. "2:05 pm EST, Tue 25 Nov"."""
    local = moment.astimezone(WATERLOO_TIME)
    hour = local.hour % 12 or 12
    half = "am" if local.hour < 12 else "pm"
    return f"{hour}:{local.minute:02d} {half} {local.tzname()}, {local:%a} {local.day} {local:%b}"


@dataclass(frozen=True)
class RenderedEmail:
    subject: str
    html: str
    text: str
    headers: dict[str, str]


@dataclass(frozen=True)
class _Content:
    """The alert's words, written once and laid out twice (plain text and HTML)."""

    subject: str
    greeting: str
    news: str
    class_number: str
    caution: str
    switched_off: str | None
    reason: str
    no_reply: str
    watchlist_url: str
    stop_all_url: str


def _content(alert: CourseOpeningAlert, frontend_url: str) -> _Content:
    course = f"{alert.course_code} ({alert.term_label})" if alert.term_label else alert.course_code
    watchlist_url = f"{frontend_url.rstrip('/')}/app/watchlist"
    if alert.is_test:
        news = (f"This is a test of your {BRAND} seat alert for {course}. "
                "No seat was checked, and your watchlist is unchanged.")
    else:
        news = f"{course} has an open seat."
        if alert.seats is not None:
            verb = "was" if alert.seats.available == 1 else "were"
            news += f" {alert.seats.available} of {alert.seats.capacity} seats {verb} open"
            if alert.checked_at is not None:
                news += f" when we checked at {format_check_time(alert.checked_at)}"
            news += "."
    return _Content(
        subject=("[Test] " if alert.is_test else "") + f"Seat open in {course}",
        greeting=f"Hi {alert.student_name},",
        news=news,
        class_number=f"Class number: {alert.class_number}. Add it in Quest now.",
        caution=("Seats can fill again within minutes, and some open seats may be reserved for particular "
                 "programs or years, so Quest may still not let you enrol."),
        switched_off=None if alert.is_test else (
            "This alert is now off: each alert sends one email. To hear about this class again, "
            "turn its alert back on in your watchlist."
        ),
        reason=f"{BRAND} sent this because you turned on a seat alert for {alert.course_code}.",
        no_reply="Replies to this address are not read.",
        watchlist_url=watchlist_url,
        stop_all_url=f"{watchlist_url}?unsubscribe=true",
    )


def _text(content: _Content) -> str:
    body = [content.greeting, content.news, f"{content.class_number}\n{QUEST_URL}", content.caution]
    if content.switched_off:
        body.append(f"{content.switched_off}\n{content.watchlist_url}")
    footer = [content.reason, f"Turn off every seat alert: {content.stop_all_url}", content.no_reply]
    return "\n\n".join(body) + "\n\n--\n" + "\n".join(footer)


def _html(content: _Content) -> str:
    def esc(value: str) -> str:
        return html.escape(value, quote=True)

    def paragraph(value: str, link: tuple[str, str] | None = None) -> str:
        anchor = f' <a href="{esc(link[0])}" style="color:#18181b;">{esc(link[1])}</a>' if link else ""
        return f'<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#3f3f46;">{esc(value)}{anchor}</p>'

    switched_off = ""
    if content.switched_off:
        switched_off = paragraph(content.switched_off, (content.watchlist_url, "Open your watchlist"))
    return f"""\
<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>{esc(content.subject)}</title></head>
<body style="margin:0;padding:0;background-color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f4f4f5;padding:32px 16px;">
    <tr><td align="center">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;">
        <tr><td style="padding:0 0 20px;font-size:24px;font-weight:800;color:#18181b;">{esc(BRAND)}</td></tr>
        <tr><td style="background-color:#ffffff;border-radius:12px;padding:32px 28px;">
          <h1 style="margin:0 0 16px;font-size:22px;color:#18181b;">{esc(content.greeting)}</h1>
          {paragraph(content.news)}
          <p style="margin:0 0 16px;font-size:18px;font-weight:700;color:#18181b;">{esc(content.class_number)}</p>
          <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 24px;">
            <tr><td style="background-color:#18181b;border-radius:8px;">
              <a href="{esc(QUEST_URL)}" target="_blank" style="display:inline-block;padding:12px 28px;font-size:16px;font-weight:600;color:#fed34c;text-decoration:none;">Open Quest</a>
            </td></tr>
          </table>
          {paragraph(content.caution)}
          {switched_off}
        </td></tr>
        <tr><td style="padding:20px 8px;font-size:12px;line-height:1.5;color:#71717a;">
          {esc(content.reason)}<br>
          <a href="{esc(content.stop_all_url)}" style="color:#71717a;">Turn off every seat alert</a><br>
          {esc(content.no_reply)}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>"""


def render_alert(alert: CourseOpeningAlert, frontend_url: str) -> RenderedEmail:
    """Subject, HTML, plain text and headers of the alert, with links into the app at `frontend_url`."""
    content = _content(alert, frontend_url)
    return RenderedEmail(
        subject=content.subject,
        html=_html(content),
        text=_text(content),
        headers={"List-Unsubscribe": f"<{content.stop_all_url}>"},
    )


# ── Sending ────────────────────────────────────────────────────────
def _status_code(error: ResendError) -> int | None:
    try:
        return int(str(error.code))
    except ValueError:
        return None


_QUOTA_EXCEEDED = frozenset({"daily_quota_exceeded", "monthly_quota_exceeded"})


def _failed(error: Exception, alert: CourseOpeningAlert) -> AlertResponse:
    if not isinstance(error, ResendError):
        # Chiefly the SDK's NoContentError: a 200 without a body, after the message may have gone out.
        return AlertResponse(success=False, failure=SendFailure.UNCONFIRMED,
                             message=f"{type(error).__name__} from Resend")
    status, kind = _status_code(error), error.error_type
    # Resend's own words help whoever reads the log; the recipient is cut out should they quote it.
    message = re.sub(re.escape(alert.student_email), "<recipient>", f"Resend {status} {kind}: {error.message}",
                     flags=re.IGNORECASE)
    if status == 409 and kind == "invalid_idempotent_request":
        # Resend holds a request it took under this key, with another body (seats and check time change
        # between attempts): this alert has been sent.
        return AlertResponse(success=True, message="already sent under this idempotency key")
    if status in (401, 403) or (status == 429 and kind in _QUOTA_EXCEEDED):
        failure = SendFailure.SETUP
    elif status in (400, 422):
        failure = SendFailure.REJECTED
    elif status is not None and 400 <= status < 500 and status != 409:
        failure = SendFailure.REFUSED
    else:
        # A timeout or lost connection reaches here as the SDK's HttpClientError with code 500.
        failure = SendFailure.UNCONFIRMED
    return AlertResponse(success=False, failure=failure, message=message)


class EmailService:
    """Sends seat alerts through Resend with the key in the settings."""

    def send_course_opening(self, alert: CourseOpeningAlert) -> AlertResponse:
        api_key = settings.resend_api_key
        if not api_key:
            return AlertResponse(success=False, failure=SendFailure.NOT_CONFIGURED, message="RESEND_API_KEY is not set")
        resend.api_key = api_key
        email = render_alert(alert, settings.frontend_url)
        params: resend.Emails.SendParams = {
            "from": SENDER,
            "to": [alert.student_email],
            "reply_to": REPLY_TO,
            "subject": email.subject,
            "html": email.html,
            "text": email.text,
            "headers": email.headers,
        }
        options: resend.Emails.SendOptions | None = (
            {"idempotency_key": alert.idempotency_key} if alert.idempotency_key else None
        )
        try:
            sent = resend.Emails.send(params, options)
        except Exception as exc:  # noqa: BLE001  the result says what failed; the caller decides what to do
            return _failed(exc, alert)
        resend_id = sent.get("id") if isinstance(sent, dict) else getattr(sent, "id", None)
        return AlertResponse(success=True, message="sent", resend_id=resend_id)


_service = EmailService()


def get_email_service() -> EmailService:
    return _service
