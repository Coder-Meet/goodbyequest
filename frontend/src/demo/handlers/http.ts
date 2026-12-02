import { HttpResponse, type JsonBodyType } from "msw";
import type { RawValidationIssue } from "../contract";
import type { HandlerContext } from "./context";

/**
 * FastAPI's HTTPException: the handlers throw it, and `handle` turns it into the backend's error
 * body. `detail` keeps the three shapes the backend sends: a string, an object with `error` and
 * `message`, or a list of validation issues.
 */
export class BackendError extends Error {
  readonly status: number;
  readonly detail: string | { error: string; message: string; [extra: string]: unknown } | RawValidationIssue[];
  readonly headers: Readonly<Record<string, string>>;

  constructor(status: number, detail: BackendError["detail"], headers: Readonly<Record<string, string>> = {}) {
    super(`${status}: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
    this.name = "BackendError";
    this.status = status;
    this.detail = detail;
    this.headers = headers;
  }

  toResponse(): Response {
    return HttpResponse.json({ detail: this.detail }, { status: this.status, headers: this.headers });
  }
}

export const notFound = (detail: string) => new BackendError(404, detail);

/** An unhandled exception in FastAPI: 500 with a plain-text body, not JSON. */
export function internalServerError(): Response {
  return new HttpResponse("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain; charset=utf-8" } });
}

export function json(body: JsonBodyType): Response {
  return HttpResponse.json(body);
}

/** What a resolver receives; MSW passes more, which the demo does not need. */
interface ResolverInfo<Params> {
  request: Request;
  params: Params;
}

/**
 * Wraps a route's resolver: the scenario's transport behaviour first, then the route, with a
 * thrown `BackendError` turned into its response. Anything else thrown is a bug and propagates.
 */
export function handle<Params>(context: Pick<HandlerContext, "intercept">, resolver: (info: ResolverInfo<Params>) => Response | Promise<Response>) {
  return async (info: ResolverInfo<Params>): Promise<Response> => {
    const forced = await context.intercept(info.request);
    if (forced !== null) return forced;
    try {
      return await resolver(info);
    } catch (error) {
      if (error instanceof BackendError) return error.toResponse();
      throw error;
    }
  };
}

/** Path parameters arrive as strings (a `:id` that appears once). */
export type IdParams<Name extends string> = Record<Name, string>;
