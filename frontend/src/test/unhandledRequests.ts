interface RequestEvent {
  request: Request;
}

/** Listens to the MSW server's life-cycle events; see setup.ts. */
interface UnhandledRequestLog {
  /** For `server.events.on("request:start")`: notes which test made each request. */
  readonly onRequestStart: (event: RequestEvent) => void;
  /** For `server.events.on("request:unhandled")`: records a request no handler answered. */
  readonly onRequestUnhandled: (event: RequestEvent) => void;
  /**
   * For `server.events.on("unhandledException")`: records a handler that threw. MSW answers such a
   * request with a 500 of its own, which a page test expecting an error state would take for the
   * backend's, so a mock that crashed would pass unnoticed.
   */
  readonly onUnhandledException: (event: RequestEvent & { error: Error }) => void;
  /**
   * Throws one error naming every request recorded since the last call, and forgets them. setup.ts
   * calls it after each test, so the test fails even when the code under test caught the rejected
   * `fetch` (as TanStack Query does, turning it into an error state).
   */
  assertNone: () => void;
}

interface Recorded {
  request: string;
  madeBy: string | undefined;
  /** Set when a handler threw; unset when no handler answered at all. */
  thrown?: Error;
}

/**
 * `currentTest` names the running test. A request MSW refuses only after its test has ended fails
 * a later check, so the error then names the test that made it.
 */
export function createUnhandledRequestLog(currentTest: () => string | undefined): UnhandledRequestLog {
  const madeBy = new WeakMap<Request, string | undefined>();
  const recorded: Recorded[] = [];
  const nameOf = (request: Request) => `${request.method} ${request.url}`;
  const line = ({ request, madeBy: test, thrown }: Recorded, checking: string | undefined) => {
    const cause = thrown === undefined ? "" : ` (${String(thrown)})`;
    return test === undefined || test === checking
      ? `  ${request}${cause}`
      : `  ${request}${cause} (made by "${test}", which ended before the request was refused)`;
  };
  const section = (heading: string, entries: readonly Recorded[], checking: string | undefined) =>
    `${heading} ${entries.length === 1 ? "this request" : "these requests"}:\n${entries.map((entry) => line(entry, checking)).join("\n")}`;

  return {
    onRequestStart: ({ request }) => {
      madeBy.set(request, currentTest());
    },
    onRequestUnhandled: ({ request }) => {
      recorded.push({ request: nameOf(request), madeBy: madeBy.get(request) });
    },
    onUnhandledException: ({ request, error }) => {
      recorded.push({ request: nameOf(request), madeBy: madeBy.get(request), thrown: error });
    },
    assertNone: () => {
      const entries = recorded.splice(0);
      if (entries.length === 0) return;
      const checking = currentTest();
      const unanswered = entries.filter((entry) => entry.thrown === undefined);
      const crashed = entries.filter((entry) => entry.thrown !== undefined);
      const sections = [
        ...(unanswered.length > 0 ? [section("No mock handler answered", unanswered, checking)] : []),
        ...(crashed.length > 0 ? [section("A mock handler threw while answering", crashed, checking)] : []),
      ];
      throw new Error(sections.join("\n"));
    },
  };
}
