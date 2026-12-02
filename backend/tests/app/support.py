"""Helpers shared by the app shell's tests."""

from coursematch.config.settings import Settings

NS_PER_SECOND = 1_000_000_000


def production_settings(**values: object) -> Settings:
    """Settings as production has them (ENVIRONMENT=production), on the test environment's values otherwise."""
    return Settings(ENVIRONMENT="production", **values)


class Clock:
    """A monotonic nanosecond clock that moves only when the test advances it (RateLimiter's clock)."""

    def __init__(self) -> None:
        self.now = 10 * NS_PER_SECOND

    def __call__(self) -> int:
        return self.now

    def advance(self, seconds: float) -> None:
        self.now += round(seconds * NS_PER_SECOND)


class ScriptedBuild:
    """Stands in for main._import_and_build_agent: each call takes the next outcome, the last one repeats.

    An outcome that is an exception is raised; anything else is the agent the build returns.
    """

    def __init__(self, *outcomes: object) -> None:
        self._outcomes = list(outcomes)
        self.calls = 0

    def __call__(self) -> object:
        self.calls += 1
        outcome = self._outcomes.pop(0) if len(self._outcomes) > 1 else self._outcomes[0]
        if isinstance(outcome, BaseException):
            raise outcome
        return outcome
