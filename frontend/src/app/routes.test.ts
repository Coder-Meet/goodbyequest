import { matchRoutes } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { appRoutes } from "./router";
import { routes } from "./routes";

describe("routes", () => {
  it("encodes a course code exactly once", () => {
    expect(routes.course("CS 135")).toBe("/app/courses/CS%20135");
    expect(routes.course("A/B 100%")).toBe("/app/courses/A%2FB%20100%25");
  });

  it("carries the return path to the sign-in page as one parameter", () => {
    expect(routes.auth()).toBe("/auth");
    const url = new URL(routes.auth("/app/watchlist?unsubscribe=true"), "https://www.goodbyequest.com");
    expect(url.pathname).toBe("/auth");
    expect(url.searchParams.get("redirect")).toBe("/app/watchlist?unsubscribe=true");
  });

  it("links to one schedule with a query parameter", () => {
    expect(routes.schedule()).toBe("/app/schedule");
    expect(routes.schedule(412)).toBe("/app/schedule?schedule=412");
  });

  it.each([
    ["landing", routes.landing(), "/"],
    ["auth", routes.auth("/app/chat"), "/auth"],
    ["chat", routes.chat(), "chat/:threadId?"],
    ["chat thread", routes.chatThread(9254), "chat/:threadId?"],
    ["schedule", routes.schedule(412), "schedule"],
    ["courses", routes.courses(), "courses"],
    ["course", routes.course("CS 135"), "courses/:courseId"],
    ["professor", routes.professor(6163), "professors/:professorId"],
    ["watchlist", routes.watchlist(), "watchlist"],
    ["settings", routes.settings(), "settings"],
    ["gallery", routes.gallery(), "/__gallery"],
  ])("builds a %s URL that the router serves with the right page", (_name, url, pattern) => {
    const { pathname } = new URL(url, "https://www.goodbyequest.com");
    const leaf = matchRoutes(appRoutes, pathname)?.at(-1);
    expect(leaf?.route.path).toBe(pattern);
  });

  it("gives the router back the course code it was built from", () => {
    const leaf = matchRoutes(appRoutes, routes.course("A/B 100%"))?.at(-1);
    expect(leaf?.params.courseId).toBe("A/B 100%");
  });

  it("sends /app to the index route, which redirects to the chat", () => {
    const leaf = matchRoutes(appRoutes, routes.app())?.at(-1);
    expect(leaf?.route.index).toBe(true);
  });
});
