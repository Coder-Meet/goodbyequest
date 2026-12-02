import { act, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { beforeAll, describe, expect, it } from "vitest";
import { internalServerError } from "@/demo/handlers/http";
import { server } from "@/test/server";
import { CS_341, deferred, findLoadedCourse, LOAD_PAGE_CHUNKS_TIMEOUT, loadPageChunks, nextRequestBody, openCourse, recordRequests, requestsTo } from "./testing/page";

/**
 * The course page's states and its place in the app (map 2.8 CD-01 to CD-05, CD-17, CD-18, CD-25,
 * CD-26; 5.10): loading, not found, failed with Retry, the back control, and a page that always
 * belongs to its address.
 */

/** The page's own back control; the rail and the tab bar have a "Courses" link of their own. */
const head = () => within(screen.getByRole("main")).getByRole("link", { name: "Courses" });

/** Where the app is now. A route's code loads before the router moves, so wait for it. */
const settlesAt = async (router: { state: { location: { pathname: string; search: string } } }, address: string) =>
  waitFor(() => expect(`${router.state.location.pathname}${router.state.location.search}`).toBe(address));

beforeAll(loadPageChunks, LOAD_PAGE_CHUNKS_TIMEOUT);

describe("loading (CD-01, CD-02)", () => {
  it("asks for the course for the selected term, and keeps the head and its back control while it waits", async () => {
    const hold = deferred();
    server.use(
      http.get("*/api/courses/:courseId/detail", async () => {
        await hold.promise;
        return undefined;
      }),
    );
    const requests = recordRequests();
    openCourse();

    expect(await screen.findByText("Loading CS 341…")).toBeInTheDocument();
    expect(head()).toHaveAttribute("href", "/app/courses");
    expect(screen.getByRole("heading", { level: 1, name: "CS 341" })).toBeInTheDocument();
    expect(requestsTo(requests, "detail")).toEqual(["GET /api/courses/CS%20341/detail?term=1271"]);

    hold.resolve();
    expect(await findLoadedCourse("CS 341")).toBeInTheDocument();
    expect(screen.queryByText("Loading CS 341…")).not.toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "CS 341 Algorithms" })).toBeInTheDocument();
  });

  it("asks again, for the new term, when the student switches term (CD-01)", async () => {
    const requests = recordRequests();
    const { user } = openCourse("/app/courses/CS%20135");
    await findLoadedCourse("CS 135");
    expect(screen.getByText("Winter 2027", { selector: "dt" })).toBeInTheDocument();

    // The rail's term switcher.
    await user.click(await screen.findByRole("button", { name: /^Term Winter 2027/ }));
    await user.click(await screen.findByRole("menuitemradio", { name: /Spring 2027/ }));

    // The demo has CS 135 sections in Spring 2027.
    expect(await screen.findByText("Spring 2027", { selector: "dt" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { level: 2, name: /^\d+ sections?$/ })).toBeInTheDocument();
    expect(screen.queryByText("Winter 2027", { selector: "dt" })).not.toBeInTheDocument();
    const asked = requestsTo(requests, "detail");
    expect(asked[0]).toBe("GET /api/courses/CS%20135/detail?term=1271");
    expect(asked.at(-1)).toBe("GET /api/courses/CS%20135/detail?term=1275");
    expect(new Set(asked).size).toBe(2);
  });

  it("starts a fresh page for each term, even when the term’s course is already loaded (CD-17)", async () => {
    const { user } = openCourse();
    await findLoadedCourse("CS 341");
    const reviews = () => within(screen.getByRole("main")).getByRole("region", { name: "Student reviews" });
    const switchTerm = async (from: string, to: string) => {
      await user.click(await screen.findByRole("button", { name: new RegExp(`^Term ${from}`) }));
      await user.click(await screen.findByRole("menuitemradio", { name: new RegExp(to) }));
      expect(await screen.findByText(to, { selector: "dt" })).toBeInTheDocument();
    };

    await switchTerm("Winter 2027", "Spring 2027");
    await user.click(within(reviews()).getByRole("button", { name: "Show all 20 reviews" }));
    expect(within(reviews()).getAllByRole("article")).toHaveLength(20);

    // Winter 2027's detail is still cached, so it shows at once; the list it shows is the fresh one.
    await switchTerm("Spring 2027", "Winter 2027");
    expect(within(reviews()).getAllByRole("article")).toHaveLength(6);
    expect(within(reviews()).getByRole("button", { name: "Show all 20 reviews" })).toBeInTheDocument();
  });

  it("names the tab after the course once it has loaded (G-04)", async () => {
    openCourse();
    await findLoadedCourse("CS 341");
    await waitFor(() => expect(document.title).toBe("CS 341 Algorithms · GoodbyeQuest"));
  });
});

describe("not found (CD-03, CD-26)", () => {
  it("says there is no such course, and goes back to Courses", async () => {
    const { user, router } = openCourse("/app/courses/FAKE%20999");
    expect(await screen.findByRole("heading", { level: 1, name: "Course not found." })).toBeInTheDocument();
    expect(screen.getByText(/There is no course called/)).toHaveTextContent(
      "There is no course called FAKE 999 in UW’s catalogue. The link may be old, or the code in it may be mistyped.",
    );
    expect(screen.getByRole("link", { name: "Ask the advisor" })).toHaveAttribute("href", "/app/chat");
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument();
    // Not "FAKE 999", the code in the address, which names no course.
    await waitFor(() => expect(document.title).toBe("Course not found · GoodbyeQuest"));

    await user.click(screen.getByRole("link", { name: "Back to courses" }));
    await settlesAt(router, "/app/courses");
  });

  it("shows the not-found state for a malformed address, asking with the code encoded once (CD-26)", async () => {
    const requests = recordRequests();
    openCourse("/app/courses/100%25");
    expect(await screen.findByRole("heading", { level: 1, name: "Course not found." })).toBeInTheDocument();
    expect(screen.getByText(/There is no course called/)).toHaveTextContent("There is no course called 100% in UW’s catalogue.");
    expect(requestsTo(requests, "detail")).toEqual(["GET /api/courses/100%25/detail?term=1271"]);
  });

  it("asks nothing for an address that names no course", async () => {
    const requests = recordRequests();
    openCourse("/app/courses/%20");
    expect(await screen.findByRole("heading", { level: 1, name: "Course not found." })).toBeInTheDocument();
    expect(screen.getByText("There is no course at this address. The link may be old, or mistyped.")).toBeInTheDocument();
    expect(requestsTo(requests, "detail")).toEqual([]);
  });
});

describe("failed (CD-04)", () => {
  it("says what happened and when, keeps the way back, and loads the course on Retry", async () => {
    let fail = true;
    const retry = deferred();
    server.use(
      http.get("*/api/courses/:courseId/detail", async () => {
        if (fail) return internalServerError();
        await retry.promise;
        return undefined;
      }),
    );
    const { user } = openCourse();

    expect(await screen.findByRole("heading", { level: 1, name: "Couldn’t load CS 341." })).toBeInTheDocument();
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(/^The server had a problem at \d{2}:\d{2}\. Your schedules and watchlist are not affected\./);
    expect(alert).not.toHaveTextContent(/Internal Server Error|500/);
    expect(screen.getByRole("link", { name: "Back to courses" })).toHaveAttribute("href", "/app/courses");
    expect(screen.queryByText("Course not found.")).not.toBeInTheDocument();

    fail = false;
    await user.click(within(alert).getByRole("button", { name: "Retry" }));
    // The failure stays while the retry runs, its Retry busy rather than swapped for the loader.
    await waitFor(() => expect(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" })).toHaveAttribute("aria-busy", "true"));
    expect(within(screen.getByRole("alert")).getByRole("button", { name: "Retry" })).toBeDisabled();
    expect(screen.queryByText("Loading CS 341…")).not.toBeInTheDocument();
    retry.resolve();
    expect(await findLoadedCourse("CS 341")).toBeInTheDocument();
  });

  it("says a timeout is a timeout", async () => {
    server.use(http.get("*/api/courses/:courseId/detail", () => new HttpResponse(null, { status: 408 })));
    openCourse();
    expect(await screen.findByRole("alert")).toHaveTextContent(/^The request timed out at \d{2}:\d{2}\./);
  });
});

describe("the back control (CD-05)", () => {
  it("returns to the explorer with the search the student left it with", async () => {
    const { user, router } = openCourse("/app/courses?q=cs+341&sort=reviews");
    // The explorer is on screen first, then the student opens the course from it.
    await waitFor(() => expect(router.state.initialized && router.state.navigation.state === "idle").toBe(true));
    await act(() => router.navigate(CS_341));
    await findLoadedCourse("CS 341");
    // The head shows the course's code beside the way back.
    expect(within(screen.getByRole("navigation", { name: "Breadcrumb" })).getByText("CS 341")).toHaveAttribute("aria-current", "page");

    await user.click(head());
    await settlesAt(router, "/app/courses?q=cs+341&sort=reviews");
  });

  it("goes back past every course opened from this one, to the explorer and its search", async () => {
    const { user, router } = openCourse("/app/courses?q=algorithms");
    await waitFor(() => expect(router.state.initialized && router.state.navigation.state === "idle").toBe(true));
    await act(() => router.navigate(CS_341));
    await findLoadedCourse("CS 341");
    await user.click(within(screen.getByRole("table", { name: "More CS courses" })).getByRole("link", { name: "CS 115" }));
    await findLoadedCourse("CS 115");
    await user.click(within(screen.getByRole("table", { name: "More CS courses" })).getByRole("link", { name: "CS 116" }));
    await findLoadedCourse("CS 116");

    await user.click(head());
    await settlesAt(router, "/app/courses?q=algorithms");
  });

  it("opens the explorer when the course was opened straight from a link", async () => {
    const { user, router } = openCourse();
    await findLoadedCourse("CS 341");
    await user.click(within(screen.getByRole("table", { name: "More CS courses" })).getByRole("link", { name: "CS 115" }));
    await findLoadedCourse("CS 115");
    await user.click(head());
    await settlesAt(router, "/app/courses");
    expect(router.state.historyAction).toBe("PUSH");
  });
});

describe("the page belongs to its address (CD-17, CD-18, CD-25)", () => {
  it("works for a code written in lower case, and acts on the course’s own code (CD-25)", async () => {
    const requests = recordRequests();
    // A new student: Schedule creates their first schedule and adds straight to it.
    const { user } = openCourse("/app/courses/cs%20341", { scenario: "empty" });
    await findLoadedCourse("CS 341");
    expect(screen.getByRole("heading", { level: 1, name: "CS 341 Algorithms" })).toBeInTheDocument();
    expect(requestsTo(requests, "seats")).toEqual(["GET /api/courses/CS%20341/seats?term=1271"]);

    const added = nextRequestBody("POST", /^\/api\/schedules\/\d+\/courses$/);
    const lec003 = within(screen.getByRole("table", { name: "CS 341 sections" })).getByRole("row", { name: /LEC 003/ });
    await user.click(within(lec003).getByRole("button", { name: "Add CS 341 LEC 003 to a schedule" }));
    expect(await added).toMatchObject({ section_id: 5891, course_id: "CS 341" });
  });

  it("starts the next course fresh, even one already loaded: its lists collapsed and its own seats (CD-17)", async () => {
    // MATH 135's live seats never answer; CS 341's do.
    server.use(http.get("*/api/courses/:courseId/seats", ({ params }) => (params.courseId === "MATH 135" ? internalServerError() : undefined)));
    // MATH 135 first, so its data is cached and the page goes straight to it later, with no loading in between.
    const { user, router } = openCourse("/app/courses/MATH%20135");
    await findLoadedCourse("MATH 135");
    await act(() => router.navigate(CS_341));
    await findLoadedCourse("CS 341");
    await user.click(screen.getByRole("button", { name: "Show all 9" }));
    await user.click(screen.getByRole("button", { name: "Show all 20 reviews" }));
    await waitFor(() => expect(screen.getAllByText(/Seats updated/)[0]).toBeInTheDocument());

    await act(() => router.navigate("/app/courses/MATH%20135"));
    await findLoadedCourse("MATH 135");
    expect(screen.getByRole("button", { name: "Show all 6" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Show all 20 reviews" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getAllByText("Saved seats, not live")[0]).toBeInTheDocument();
    expect(screen.queryByText(/Seats updated/)).not.toBeInTheDocument();
  });

  it("ends on the last course asked for, however the answers race (CD-18)", async () => {
    const slowB = deferred();
    server.use(
      http.get("*/api/courses/:courseId/detail", async ({ params }) => {
        if (params.courseId === "CS 479") await slowB.promise;
        return undefined;
      }),
    );
    const { router } = openCourse();
    await findLoadedCourse("CS 341");

    await act(() => router.navigate("/app/courses/CS%20479"));
    await act(() => router.navigate("/app/courses/MATH%20135"));
    await findLoadedCourse("MATH 135");
    slowB.resolve();

    await waitFor(() => expect(router.state.location.pathname).toBe("/app/courses/MATH%20135"));
    // Give B's late answer every chance to land; the page must still be C's.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(screen.getByRole("heading", { level: 1, name: /^MATH 135/ })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, name: /^CS 479/ })).not.toBeInTheDocument();
  });

  it("opens a course from More CS courses at its top, and loads it (CD-23)", async () => {
    const { user, router } = openCourse();
    await findLoadedCourse("CS 341");
    const main = screen.getByRole("main");
    main.scrollTop = 1200;

    const more = screen.getByRole("table", { name: "More CS courses" });
    await user.click(within(more).getByRole("link", { name: "CS 115" }));
    expect(router.state.location.pathname).toBe("/app/courses/CS%20115");
    expect(main.scrollTop).toBe(0);
    expect(await screen.findByRole("heading", { level: 1, name: /^CS 115/ })).toBeInTheDocument();
  });
});
