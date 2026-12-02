import { getResponse } from "msw";
import { describe, expect, it } from "vitest";
import { demoBackend } from "@/test/server";

/** Every route in api-contract.md that the demo answers, one request each. */
const ANSWERED: readonly [method: string, path: string][] = [
  ["GET", "/health"],
  ["GET", "/api/ping"],
  ["GET", "/api/terms"],
  ["POST", "/api/terms/select"],
  ["GET", "/api/courses/suggest?q=cs"],
  ["GET", "/api/courses/search"],
  ["GET", "/api/courses/CS%20341"],
  ["GET", "/api/courses/CS%20341/detail"],
  ["GET", "/api/courses/CS%20341/sections"],
  ["GET", "/api/courses/CS%20341/seats"],
  ["GET", "/api/courses/CS%20341/professors"],
  ["GET", "/api/professors/7243"],
  ["GET", "/api/auth/profile"],
  ["PUT", "/api/auth/profile"],
  ["POST", "/api/chat/upload"],
  ["POST", "/api/chat/message"],
  ["GET", "/api/chat/threads"],
  ["POST", "/api/chat/threads"],
  ["GET", "/api/chat/threads/9301"],
  ["DELETE", "/api/chat/threads/9301"],
  ["GET", "/api/chat/usage"],
  ["GET", "/api/schedules"],
  ["POST", "/api/schedules"],
  ["GET", "/api/schedules/412"],
  ["PATCH", "/api/schedules/412"],
  ["DELETE", "/api/schedules/412"],
  ["POST", "/api/schedules/412/courses"],
  ["DELETE", "/api/schedules/412/courses/5607"],
  ["GET", "/api/schedules/412/ai-threads"],
  ["POST", "/api/schedules/412/ai-threads"],
  ["GET", "/api/schedules/412/ai-threads/9310/messages"],
  ["POST", "/api/schedules/412/ai-assist"],
  ["POST", "/api/schedules/412/apply-changes"],
  ["GET", "/api/watchlist"],
  ["POST", "/api/watchlist"],
  ["DELETE", "/api/watchlist/228"],
  ["POST", "/api/watchlist/228/notify"],
];

const respond = (method: string, path: string) => getResponse([...demoBackend.handlers], new Request(new URL(path, "http://localhost:4350"), { method }));

describe("route coverage", () => {
  it.each(ANSWERED)("%s %s has a handler", async (method, path) => {
    expect(await respond(method, path)).toBeInstanceOf(Response);
  });

  it.each([
    // Sends real email in production and must not be wired into the UI (api-contract.md).
    ["POST", "/api/watchlist/test-notify"],
    // Lets any signed-in user send a branded email anywhere; removed from the backend's main branch.
    ["POST", "/api/alerts/course-opening"],
  ])("%s %s is deliberately unanswered, so a call to it fails the test that makes it", async (method, path) => {
    expect(await respond(method, path)).toBeUndefined();
  });
});
