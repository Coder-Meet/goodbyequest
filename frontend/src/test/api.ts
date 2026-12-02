import { DEMO_TOKEN } from "@/demo/demoSession";

export interface ApiCallOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  /** Sent as JSON, or as is when it is FormData or a string. */
  body?: unknown;
  /** The bearer token; null sends no Authorization header. */
  token?: string | null;
}

export interface ApiCallResult {
  status: number;
  headers: Headers;
  /** The parsed JSON body, or the text when the response is not JSON. */
  body: unknown;
}

/**
 * Calls the mock backend the way the app's client would, with the demo token unless told
 * otherwise. For tests of the handlers themselves; page tests go through the app.
 */
export async function callApi(path: string, { method = "GET", body, token = DEMO_TOKEN }: ApiCallOptions = {}): Promise<ApiCallResult> {
  const headers = new Headers();
  if (token !== null) headers.set("Authorization", `Bearer ${token}`);
  let payload: BodyInit | undefined;
  if (body instanceof FormData || typeof body === "string") payload = body;
  else if (body !== undefined) {
    headers.set("Content-Type", "application/json");
    payload = JSON.stringify(body);
  }
  const response = await fetch(path, { method, headers, body: payload });
  const isJson = response.headers.get("Content-Type")?.includes("application/json") ?? false;
  const parsed: unknown = isJson ? await response.json() : await response.text();
  return { status: response.status, headers: response.headers, body: parsed };
}
