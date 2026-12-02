import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { onlineManager } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { ApiProfessorDetail } from "@/api/schemas/professors";
import trevorBrownJson from "@/demo/fixtures/public/professor-7243-trevor-brown.json";
import { buildCourse } from "@/test/factories";
import { renderWithProviders } from "@/test/render";
import { server } from "@/test/server";

/** Trevor Brown as production returned him on 19 Nov 2026: both sources, three courses, five reviews. */
const TREVOR: ApiProfessorDetail = trevorBrownJson;

/** The heading of a loaded page: the kicker and the name. */
const nameHeading = (name: string) => screen.findByRole("heading", { level: 1, name: `Professor ${name}` });

async function openProfessor(id: number | string, name: string, options: Parameters<typeof renderWithProviders>[0] = {}) {
  const page = renderWithProviders({ route: `/app/professors/${id}`, ...options });
  await nameHeading(name);
  return page;
}

/** Answers GET /api/professors/{id} with Trevor Brown changed as given, for the cases the demo data has no professor for. */
function answerProfessor(changes: Partial<ApiProfessorDetail>) {
  server.use(http.get("*/api/professors/:professorId", () => HttpResponse.json({ ...TREVOR, ...changes })));
}

/** `count` reviews: Trevor Brown's five, repeated under ids of their own. */
function reviewsOf(count: number): ApiProfessorDetail["reviews"] {
  return [...TREVOR.reviews, ...TREVOR.reviews].slice(0, count).map((review, index) => ({ ...review, id: index + 1 }));
}

/** Every professor request the page sends. */
function recordProfessorRequests(): string[] {
  const paths: string[] = [];
  const listener = ({ request }: { request: Request }) => {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/api/professors")) paths.push(pathname);
  };
  server.events.on("request:start", listener);
  onTestFinished(() => server.events.removeListener("request:start", listener));
  return paths;
}

const main = () => screen.getByRole("main");
const chapter = (name: string) => within(main()).getByRole("region", { name });
const source = (name: string) => within(chapter("Ratings")).getByRole("region", { name: new RegExp(`^${name}`) });
const strip = () => within(main()).getByRole("navigation", { name: "On this page" });
/**
 * Lays the chapters out where a scrolled page would have them: jsdom lays nothing out, so every
 * chapter's top is otherwise 0, at the strip's reading line.
 */
function placeChapters(tops: Readonly<Record<string, number>>) {
  for (const [id, top] of Object.entries(tops)) {
    const section = document.getElementById(id);
    if (section === null) throw new Error(`No #${id} chapter.`);
    vi.spyOn(section, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 800, 400));
  }
}

/** Scrolls the shell's `<main>`, which jsdom cannot: it reads as `scrollTop` down a page of `scrollHeight`. */
function scrollMain(scrollTop: number, scrollHeight: number, clientHeight: number) {
  const scroller = main();
  Object.defineProperties(scroller, {
    scrollTop: { configurable: true, value: scrollTop },
    scrollHeight: { configurable: true, value: scrollHeight },
    clientHeight: { configurable: true, value: clientHeight },
  });
  fireEvent.scroll(scroller);
}

/** jsdom does not scroll: records each element the page asks to scroll into view, for this test. */
function recordScrollIntoView(): Element[] {
  const scrolledTo: Element[] = [];
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) {
    scrolledTo.push(this);
  };
  onTestFinished(() => {
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  });
  return scrolledTo;
}

/**
 * Clicks `link` as `init` describes and says whether the page left the click to the browser (did
 * not prevent its default). jsdom's own navigation is stopped either way, as it cannot follow a path.
 */
function clickLeftToBrowser(link: HTMLElement, init: MouseEventInit): boolean {
  let leftToBrowser = false;
  const afterThePage = (event: Event) => {
    leftToBrowser = !event.defaultPrevented;
    event.preventDefault();
  };
  document.addEventListener("click", afterThePage);
  try {
    fireEvent.click(link, init);
  } finally {
    document.removeEventListener("click", afterThePage);
  }
  return leftToBrowser;
}

/** The clicks that open a link in a new tab or window, which the page must leave to the browser. */
const MODIFIED_CLICKS: [string, MouseEventInit][] = [
  ["Cmd", { metaKey: true }],
  ["Ctrl", { ctrlKey: true }],
  ["Shift", { shiftKey: true }],
];

/** A chapter's head: its heading and what is beside it. */
const chapterHead = (name: string) => within(chapter(name)).getByRole("heading", { level: 2 }).parentElement;

describe("loading and failing (PR-01, PR-02, map 5.10)", () => {
  it("shows 'Loading professor…' with the head until the professor arrives, then the page", async () => {
    renderWithProviders({ route: "/app/professors/7243" });
    expect(await screen.findByText("Loading professor…")).toBeInTheDocument();
    expect(within(main()).getByRole("link", { name: "Back" })).toBeInTheDocument();

    expect(await nameHeading("Trevor Brown")).toBeInTheDocument();
    expect(screen.queryByText("Loading professor…")).not.toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("Trevor Brown · GoodbyeQuest"));
  });

  it("says a professor the server does not know is not found, and offers Go back and the course search", async () => {
    renderWithProviders({ route: "/app/professors/999999" });
    expect(await screen.findByRole("heading", { level: 1, name: "Professor not found." })).toBeInTheDocument();
    expect(screen.getByText("There is no professor at this address. The link may be old, or the number in it may be wrong.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go back" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Search courses" })).toHaveAttribute("href", "/app/courses");
    await waitFor(() => expect(document.title).toBe("Professor not found · GoodbyeQuest"));
  });

  it.each(["abc", "0", "12abc", "-4", "1.5"])("shows 'not found' for /app/professors/%s without calling the API", async (param) => {
    const requests = recordProfessorRequests();
    renderWithProviders({ route: `/app/professors/${param}` });
    expect(await screen.findByRole("heading", { level: 1, name: "Professor not found." })).toBeInTheDocument();
    expect(requests).toEqual([]);
  });

  it("names any other failure in our words, with Retry that loads the page, and Go back", async () => {
    let failures = 1;
    server.use(
      http.get("*/api/professors/:professorId", () => {
        if (failures === 0) return HttpResponse.json(TREVOR);
        failures -= 1;
        return new HttpResponse("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain" } });
      }),
    );
    const { user } = renderWithProviders({ route: "/app/professors/7243" });

    expect(await screen.findByRole("heading", { level: 1, name: "Couldn’t load this professor." })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Something went wrong on our side. Please try again.");
    expect(screen.getByRole("alert")).not.toHaveTextContent("Internal Server Error");
    expect(screen.getByRole("button", { name: "Go back" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await nameHeading("Trevor Brown")).toBeInTheDocument();
  });

  it("shows Retry as busy, and not to be pressed again, while the retry is on its way (DESIGN-SPEC e, Button)", async () => {
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let failures = 1;
    server.use(
      http.get("*/api/professors/:professorId", async () => {
        if (failures > 0) {
          failures -= 1;
          return new HttpResponse("Internal Server Error", { status: 500, headers: { "Content-Type": "text/plain" } });
        }
        await held;
        return HttpResponse.json(TREVOR);
      }),
    );
    const { user } = renderWithProviders({ route: "/app/professors/7243" });
    await screen.findByRole("heading", { level: 1, name: "Couldn’t load this professor." });

    await user.click(screen.getByRole("button", { name: "Retry" }));
    const retry = screen.getByRole("button", { name: /Retry/ });
    await waitFor(() => expect(retry).toHaveAttribute("aria-busy", "true"));
    expect(retry).toBeDisabled();

    release();
    expect(await nameHeading("Trevor Brown")).toBeInTheDocument();
  });

  it("shows the errors scenario’s failure as an error, never as an empty page", async () => {
    renderWithProviders({ route: "/app/professors/7243", scenario: "errors" });
    expect(await screen.findByRole("heading", { level: 1, name: "Couldn’t load this professor." })).toBeInTheDocument();
    expect(screen.queryByRole("navigation", { name: "On this page" })).not.toBeInTheDocument();
  });
});

describe("Back and Go back (PR-03)", () => {
  it("goes back one entry when the student came from inside the app", async () => {
    const { router, user } = renderWithProviders({ route: "/app/settings" });
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    await act(() => router.navigate("/app/professors/7243"));
    await nameHeading("Trevor Brown");

    await user.click(within(main()).getByRole("link", { name: "Back" }));

    await waitFor(() => expect(router.state.location.pathname).toBe("/app/settings"));
    expect(router.state.historyAction).toBe("POP");
  });

  it("opens Courses when the page was opened straight from a link, and stays a real link to Courses", async () => {
    const { router, user } = await openProfessor(7243, "Trevor Brown");
    const back = within(main()).getByRole("link", { name: "Back" });
    expect(back).toHaveAttribute("href", "/app/courses");

    await user.click(back);

    await waitFor(() => expect(router.state.location.pathname).toBe("/app/courses"));
    expect(router.state.historyAction).toBe("PUSH");
  });

  it.each(MODIFIED_CLICKS)("leaves a %s-click on Back to the browser, so Courses opens in a new tab", async (_key, init) => {
    const { router } = await openProfessor(7243, "Trevor Brown");
    expect(clickLeftToBrowser(within(main()).getByRole("link", { name: "Back" }), init)).toBe(true);
    expect(router.state.location.pathname).toBe("/app/professors/7243");
  });

  it("does the same from the not-found page’s Go back", async () => {
    const { router, user } = renderWithProviders({ route: "/app/settings" });
    await screen.findByRole("heading", { level: 1, name: "Settings" });
    await act(() => router.navigate("/app/professors/abc"));
    await user.click(await screen.findByRole("button", { name: "Go back" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/settings"));
    expect(router.state.historyAction).toBe("POP");
  });
});

describe("what the professor teaches in the term (PR-04, lead ruling 13h)", () => {
  /** The course requests the page sends: the professor-filtered search and each course's sections. */
  function recordCourseRequests(): { searches: URLSearchParams[]; answeredSearches: number; sections: string[] } {
    const asked = { searches: [] as URLSearchParams[], answeredSearches: 0, sections: [] as string[] };
    const isProfessorSearch = (url: URL) => url.pathname === "/api/courses/search" && url.searchParams.has("professor");
    const record = ({ request }: { request: Request }) => {
      const url = new URL(request.url);
      if (isProfessorSearch(url)) asked.searches.push(url.searchParams);
      if (url.pathname.endsWith("/sections")) asked.sections.push(decodeURIComponent(url.pathname));
    };
    const answered = ({ request }: { request: Request }) => {
      if (isProfessorSearch(new URL(request.url))) asked.answeredSearches += 1;
    };
    server.events.on("request:start", record);
    server.events.on("response:mocked", answered);
    onTestFinished(() => {
      server.events.removeListener("request:start", record);
      server.events.removeListener("response:mocked", answered);
    });
    return asked;
  }

  it("leaves the fact out while no section of the term names the professor, with one search and no sections request", async () => {
    const asked = recordCourseRequests();
    await openProfessor(7243, "Trevor Brown");
    await waitFor(() => expect(asked.answeredSearches).toBe(1));
    const [search] = asked.searches;
    expect(search?.get("professor")).toBe("Trevor Brown");
    expect(search?.get("term")).toBe("1271");
    // The search found no course of the term listing him, so not one of his three courses is asked for.
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(asked.sections).toEqual([]);
    expect(asked.searches).toHaveLength(1);
    expect(screen.queryByText(/^Teaching in/)).toBeNull();
    expect(screen.queryByText("Not posted yet")).toBeNull();
  });

  it("lists the term’s sections that name the professor once instructors are posted, asking only for the courses that list him", async () => {
    const asked = recordCourseRequests();
    await openProfessor(7243, "Trevor Brown", { scenario: "posted" });
    const fact = (await screen.findByText("Teaching in Winter 2027")).parentElement;
    expect(fact?.querySelector("dd")?.textContent).toBe("CS 341 LEC 001, CS 341 LEC 002, CS 341 TST 201");
    expect(asked.sections).toEqual(["/api/courses/CS 341/sections"]);
  });

  it("asks for at most four courses’ sections at once, however many courses list the professor (CO-25)", async () => {
    const courses = ["CS 341", "CS 499R", "CS 798", "CS 240", "CS 245", "CS 350"];
    answerProfessor({ courses: courses.map((course_id) => ({ course_id, title: null })) });
    server.use(
      http.get("*/api/courses/search", ({ request }) => {
        if (!new URL(request.url).searchParams.has("professor")) return undefined;
        return HttpResponse.json({ results: courses.map((course_id) => buildCourse({ course_id })), total: courses.length });
      }),
    );
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let inFlight = 0;
    let most = 0;
    server.use(
      http.get("*/api/courses/:courseId/sections", async () => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        await held;
        inFlight -= 1;
        return HttpResponse.json({ sections: [], data_age_seconds: null, last_refreshed: null });
      }),
    );
    await openProfessor(7243, "Trevor Brown");
    await waitFor(() => expect(inFlight).toBe(4));
    release();
    await waitFor(() => expect(inFlight).toBe(0));
    expect(most).toBe(4);
  });

  it("leaves the fact out when the sections cannot be read, rather than guess", async () => {
    server.use(http.get("*/api/courses/:courseId/sections", () => new HttpResponse("Internal Server Error", { status: 500 })));
    await openProfessor(7243, "Trevor Brown", { scenario: "posted" });
    await waitFor(() => expect(within(main()).getAllByRole("definition")).toHaveLength(1));
    expect(screen.queryByText(/^Teaching in/)).toBeNull();
  });
});

describe("the header (PR-04)", () => {
  it("prints the name, the department, the courses and one figure per source with its count", async () => {
    await openProfessor(7243, "Trevor Brown");
    expect(screen.getByText("Computer Science")).toBeInTheDocument();
    expect(screen.getByText("· department from RateMyProfessors")).toBeInTheDocument();

    const facts = within(main()).getAllByRole("definition");
    expect(facts.map((fact) => fact.textContent)).toEqual(["CS 341, CS 499R, CS 798"]);

    const figures = within(screen.getByRole("list", { name: "Ratings at a glance" })).getAllByRole("listitem");
    expect(figures.map((figure) => figure.textContent)).toEqual([
      "4.3Liked on UW Flow21 ratings · out of 5",
      "4.4On RateMyProfessors7 ratings · out of 5",
    ]);
  });

  it("leaves a count of 0 or none out, and has no photo and no stand-in when there is no picture", async () => {
    answerProfessor({ uwflow_count: 0, rmp_num_ratings: null });
    await openProfessor(7243, "Trevor Brown");
    const figures = within(screen.getByRole("list", { name: "Ratings at a glance" })).getAllByRole("listitem");
    expect(figures.map((figure) => figure.textContent)).toEqual(["4.3Liked on UW Flowout of 5", "4.4On RateMyProfessorsout of 5"]);
    expect(within(chapter("Ratings")).queryByText(/ratings$/)).not.toBeInTheDocument();
    expect(within(main()).queryByRole("img", { name: /^Photo of/ })).not.toBeInTheDocument();
  });

  it("shows the photo when UW Flow has one", async () => {
    answerProfessor({ picture_url: "https://uwflow.com/static/prof/trevor-brown.jpg" });
    await openProfessor(7243, "Trevor Brown");
    expect(within(main()).getByRole("img", { name: "Photo of Trevor Brown" })).toHaveAttribute("src", "https://uwflow.com/static/prof/trevor-brown.jpg");
  });

  it("takes the photo away, and keeps the page, when its link no longer loads", async () => {
    answerProfessor({ picture_url: "https://uwflow.com/static/prof/gone.jpg" });
    await openProfessor(7243, "Trevor Brown");
    fireEvent.error(within(main()).getByRole("img", { name: "Photo of Trevor Brown" }));
    expect(within(main()).queryByRole("img", { name: /^Photo of/ })).not.toBeInTheDocument();
    expect(await nameHeading("Trevor Brown")).toBeInTheDocument();
  });

  it("leaves the department out when RateMyProfessors has none (the sparse professor)", async () => {
    await openProfessor(10461, "Armin Jamshidpey");
    expect(screen.queryByText(/department from RateMyProfessors/)).not.toBeInTheDocument();
    const figures = within(screen.getByRole("list", { name: "Ratings at a glance" })).getAllByRole("listitem");
    expect(figures.map((figure) => figure.textContent)).toEqual(["4.4Liked on UW Flow41 ratings · out of 5", "RateMyProfessorsNo ratings there yet."]);
  });

  it("does not print UW Flow’s 'Unknown' entry as a person", async () => {
    renderWithProviders({ route: "/app/professors/11983" });
    // No "Professor" kicker: "Professor Unnamed professor" would say it twice.
    expect(await screen.findByRole("heading", { level: 1, name: "Unnamed professor" })).toBeInTheDocument();
    expect(screen.getByText("UW Flow files reviews that name no professor under this entry, so its figures are not one person’s.")).toBeInTheDocument();
    expect(within(main()).queryByText("Unknown")).not.toBeInTheDocument();
    await waitFor(() => expect(document.title).toBe("Unnamed professor · GoodbyeQuest"));
  });
});

describe("ratings (PR-05, PR-06, BUG-39, BUG-62)", () => {
  it("draws each source’s figures with their words and counts", async () => {
    await openProfessor(7243, "Trevor Brown");
    expect(within(chapter("Ratings")).getByText(/^Two sources, each out of 5\./)).toBeInTheDocument();

    const uwFlow = source("UW Flow");
    expect(within(uwFlow).getByRole("heading", { level: 3 })).toHaveTextContent("UW Flow 21 ratings");
    expect(uwFlow).toHaveTextContent("Liked4.3Well liked");
    expect(uwFlow).toHaveTextContent("Clear4.5Clear");
    expect(uwFlow).toHaveTextContent("Engaging4.2Engaging");

    const rmp = source("RateMyProfessors");
    expect(within(rmp).getByRole("heading", { level: 3 })).toHaveTextContent("RateMyProfessors 7 ratings");
    expect(rmp).toHaveTextContent("Rating4.4Well rated");
    expect(rmp).toHaveTextContent("Take again86%would take it again");
  });

  it("draws difficulty as a position between Easier and Harder with its own words, never as a 'more is better' bar", async () => {
    await openProfessor(7243, "Trevor Brown");
    const rmp = source("RateMyProfessors");
    const difficulty = within(rmp).getByRole("img", { name: "Difficulty 4.0 out of 5, where higher is harder" });
    expect(difficulty).toHaveClass("pf-scale");
    expect(difficulty).not.toHaveClass("pf-bar");
    expect(rmp).toHaveTextContent("On the hard side");
    // Higher is harder, so the level slots that mean "better" are not drawn for it.
    const row = difficulty.parentElement;
    expect(row?.querySelectorAll("i.inline-block")).toHaveLength(0);
  });

  it("hides 'Would take again' when RateMyProfessors sends -1 for unknown", async () => {
    answerProfessor({ rmp_would_take_again: -1 });
    await openProfessor(7243, "Trevor Brown");
    expect(source("RateMyProfessors")).not.toHaveTextContent("Take again");
    expect(main()).not.toHaveTextContent("-1%");
  });

  it("keeps the RateMyProfessors block for a difficulty alone, and says it has no overall rating", async () => {
    answerProfessor({ rmp_rating: null, rmp_would_take_again: null });
    await openProfessor(7243, "Trevor Brown");
    expect(source("RateMyProfessors")).toHaveTextContent("Difficulty");
    expect(source("RateMyProfessors")).not.toHaveTextContent("Rating4.4");
    expect(within(screen.getByRole("list", { name: "Ratings at a glance" })).getByText("No overall rating there yet.")).toBeInTheDocument();
  });

  it("shows UW Flow only, with a sentence, for a professor RateMyProfessors has no ratings for (the sparse case)", async () => {
    await openProfessor(10461, "Armin Jamshidpey");
    expect(within(chapter("Ratings")).getByText(/^One source: UW Flow, out of 5/)).toBeInTheDocument();
    expect(within(chapter("Ratings")).getByText("No ratings for Armin Jamshidpey there yet, so this page shows UW Flow only.")).toBeInTheDocument();
    expect(within(chapter("Ratings")).queryByRole("region", { name: /^RateMyProfessors/ })).not.toBeInTheDocument();
  });

  it("shows RateMyProfessors only, with a sentence, when UW Flow has no ratings", async () => {
    answerProfessor({ rating_liked: null, rating_clear: 0, rating_engaging: null });
    await openProfessor(7243, "Trevor Brown");
    expect(within(chapter("Ratings")).queryByRole("region", { name: /^UW Flow/ })).not.toBeInTheDocument();
    expect(within(chapter("Ratings")).getByText("No UW Flow ratings for Trevor Brown yet, so this page shows RateMyProfessors only.")).toBeInTheDocument();
  });
});

describe("courses taught (PR-07)", () => {
  it("lists the courses, each opening its course page", async () => {
    const { router, user } = await openProfessor(7243, "Trevor Brown");
    const rows = within(chapter("Courses")).getAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringMatching(/^CS 341Algorithms/),
      "CS 499RReadings in Computer Science",
      "CS 798Advanced Research Topics",
    ]);
    expect(within(chapter("Courses")).getByText(/^Courses Trevor Brown has UW Flow reviews for\. Not a Winter 2027 timetable/)).toBeInTheDocument();

    await user.click(within(chapter("Courses")).getByRole("link", { name: "CS 499R" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/courses/CS%20499R"));
  });

  it("marks a course in the active plan with its schedule and sections", async () => {
    await openProfessor(7243, "Trevor Brown");
    const cs341 = within(chapter("Courses")).getAllByRole("listitem")[0];
    if (cs341 === undefined) throw new Error("No course rows.");
    // The demo account's newest schedule, Plan A, is its active plan; it holds CS 341 LEC 001 and TUT 101.
    await waitFor(() => expect(cs341).toHaveTextContent("In Plan A · LEC 001, TUT 101"));
    expect(within(chapter("Courses")).getAllByText(/^In /)).toHaveLength(1);
  });

  it("leaves the chapter, its link and the courses fact out when there are none", async () => {
    answerProfessor({ courses: [] });
    await openProfessor(7243, "Trevor Brown");
    expect(within(main()).queryByRole("region", { name: "Courses" })).not.toBeInTheDocument();
    expect(within(strip()).getAllByRole("link").map((link) => link.textContent)).toEqual(["Ratings", "Reviews 5"]);
    expect(screen.queryByText("Courses on UW Flow")).not.toBeInTheDocument();
  });
});

describe("reviews (PR-08, PR-09, PR-10, BUG-39, BUG-62)", () => {
  /** The reviews on screen, by their first line. */
  const reviewMetas = () => within(chapter("Student reviews")).getAllByRole("article").map((review) => review.firstElementChild?.textContent ?? "");

  it("shows the first six, then all of them on request, and back", async () => {
    const { user } = await openProfessor(6163, "Robert Garbary");
    expect(reviewMetas()).toHaveLength(6);
    expect(chapterHead("Student reviews")).toHaveTextContent(/^Student reviews6 of 13 written · from UW Flow$/);

    const toggle = within(chapter("Student reviews")).getByRole("button", { name: "Show all 13 reviews" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(reviewMetas()).toHaveLength(13);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(toggle).toHaveTextContent("Show 6 reviews");
    expect(chapterHead("Student reviews")).toHaveTextContent(/^Student reviews13 written · from UW Flow$/);

    await user.click(toggle);
    expect(reviewMetas()).toHaveLength(6);
  });

  it("has no toggle when every review already shows", async () => {
    await openProfessor(7243, "Trevor Brown");
    expect(reviewMetas()).toHaveLength(5);
    expect(within(chapter("Student reviews")).queryByRole("button")).not.toBeInTheDocument();
    expect(chapterHead("Student reviews")).toHaveTextContent(/^Student reviews5 written · from UW Flow$/);
  });

  it("shows exactly six with no toggle", async () => {
    answerProfessor({ reviews: reviewsOf(6) });
    await openProfessor(7243, "Trevor Brown");
    expect(reviewMetas()).toHaveLength(6);
    expect(within(chapter("Student reviews")).queryByRole("button")).not.toBeInTheDocument();
    expect(chapterHead("Student reviews")).toHaveTextContent(/^Student reviews6 written · from UW Flow$/);
  });

  it("hides the seventh behind 'Show all 7 reviews'", async () => {
    answerProfessor({ reviews: reviewsOf(7) });
    await openProfessor(7243, "Trevor Brown");
    expect(reviewMetas()).toHaveLength(6);
    expect(within(chapter("Student reviews")).getByRole("button", { name: "Show all 7 reviews" })).toHaveAttribute("aria-expanded", "false");
    expect(chapterHead("Student reviews")).toHaveTextContent(/^Student reviews6 of 7 written · from UW Flow$/);
  });

  it("writes liked as words and scores out of 4, never as '/5', and dates as real dates", async () => {
    await openProfessor(6163, "Robert Garbary");
    const metas = reviewMetas();
    // 2026-03-12 01:29:30.387956 is UTC: the evening of 11 March in Waterloo.
    expect(metas[0]).toBe("CS 135Liked the courseClear 4/4Engaging 4/411 Mar 2026");
    expect(metas[1]).toBe("CS 135Didn’t like the courseClear 4/4Engaging 4/48 Jan 2026");
    const reviews = chapter("Student reviews");
    expect(reviews).not.toHaveTextContent("/5");
    expect(reviews).not.toHaveTextContent("Invalid Date");
    expect(reviews).not.toHaveTextContent(/Liked: \d/);
  });

  it("reads dates with an offset too, and leaves out a score the review does not have", async () => {
    const { user } = await openProfessor(6163, "Robert Garbary");
    await user.click(within(chapter("Student reviews")).getByRole("button", { name: "Show all 13 reviews" }));
    const metas = reviewMetas();
    expect(metas[8]).toBe("MATH 138Didn’t like the course18 Jul 2025");
    expect(metas[11]).toBe("PMATH 336Liked the courseClear 4/4Engaging 4/46 Oct 2014");
  });

  it("leads with the professor comment, then the course; the course comment alone when that is all", async () => {
    await openProfessor(7243, "Trevor Brown");
    const [first, second] = within(chapter("Student reviews")).getAllByRole("article");
    if (first === undefined || second === undefined) throw new Error("Fewer than two reviews.");
    expect(within(first).getByText(/^Organised lectures and fair exams\./)).toHaveClass("text-body");
    expect(within(first).getByText("On the course.").parentElement).toHaveTextContent(/^On the course\. Mostly review if you have seen the basics before/);
    expect(within(second).getByText(/^The tutorials helped more than the lectures/)).toHaveClass("text-body");
    expect(within(second).queryByText("On the course.")).not.toBeInTheDocument();
    expect(within(chapter("Student reviews")).getByText(/or about the course when they said nothing about the professor\./)).toBeInTheDocument();
  });

  it("links each review’s course to its page", async () => {
    const { router, user } = await openProfessor(7243, "Trevor Brown");
    const [first] = within(chapter("Student reviews")).getAllByRole("article");
    if (first === undefined) throw new Error("No reviews.");
    await user.click(within(first).getByRole("link", { name: "CS 341" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/app/courses/CS%20341"));
  });
});

describe("the anchor strip and empty chapters (map 5.10)", () => {
  // That the strip adds no history entry is the e2e spec's to check: the memory router here ignores
  // a link's own navigation, so it could not see one.
  it("links the chapters the professor has, with counts, and moves to one with focus on its heading", async () => {
    const { user } = await openProfessor(7243, "Trevor Brown");
    const links = within(strip()).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["Ratings", "Courses 3", "Reviews 5"]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["#ratings", "#taught", "#reviews"]);

    const scrolledTo = recordScrollIntoView();

    await user.click(within(strip()).getByRole("link", { name: "Reviews 5" }));

    expect(scrolledTo).toEqual([chapter("Student reviews")]);
    expect(within(chapter("Student reviews")).getByRole("heading", { level: 2 })).toHaveFocus();
  });

  it("marks the chapter being read again when the window changes size, without a scroll", async () => {
    await openProfessor(7243, "Trevor Brown");
    const current = () => within(strip()).getByRole("link", { current: "location" });
    // Unplaced, every chapter's top is at the reading line, so the last one is marked.
    expect(current()).toHaveTextContent("Reviews 5");

    // After a rotation the later chapters sit below the reading line.
    placeChapters({ taught: 600, reviews: 1200 });
    fireEvent(window, new Event("resize"));

    await waitFor(() => expect(current()).toHaveTextContent("Ratings"));
  });

  it("marks the last chapter at the end of the page, though it is too short to reach the reading line", async () => {
    await openProfessor(7243, "Trevor Brown");
    const current = () => within(strip()).getByRole("link", { current: "location" });
    placeChapters({ ratings: -900, taught: -300, reviews: 400 });

    scrollMain(600, 2000, 800);
    await waitFor(() => expect(current()).toHaveTextContent("Courses 3"));

    scrollMain(1200, 2000, 800);
    await waitFor(() => expect(current()).toHaveTextContent("Reviews 5"));
  });

  it.each(MODIFIED_CLICKS)("leaves a %s-click on a strip link to the browser, and moves nothing", async (_key, init) => {
    await openProfessor(7243, "Trevor Brown");
    const scrolledTo = recordScrollIntoView();
    const link = within(strip()).getByRole("link", { name: "Reviews 5" });

    expect(clickLeftToBrowser(link, init)).toBe(true);
    expect(scrolledTo).toEqual([]);
    expect(within(chapter("Student reviews")).getByRole("heading", { level: 2 })).not.toHaveFocus();
  });

  it("leaves out the reviews chapter and its link for a professor with none (the sparse case)", async () => {
    await openProfessor(10595, "Sylvie Lynne Davies");
    expect(within(main()).queryByRole("region", { name: "Student reviews" })).not.toBeInTheDocument();
    expect(within(strip()).getAllByRole("link").map((link) => link.textContent)).toEqual(["Ratings", "Courses 1"]);
    expect(within(chapter("Ratings")).getByText("No ratings for Sylvie Lynne Davies there yet, so this page shows UW Flow only.")).toBeInTheDocument();
  });

  it("says so in a sentence when there are no ratings, courses or reviews at all", async () => {
    answerProfessor({
      rating_liked: null,
      rating_clear: null,
      rating_engaging: null,
      uwflow_count: 0,
      rmp_rating: null,
      rmp_difficulty: null,
      rmp_would_take_again: null,
      rmp_num_ratings: null,
      courses: [],
      reviews: [],
    });
    await openProfessor(7243, "Trevor Brown");
    expect(screen.getByText("UW Flow and RateMyProfessors have no ratings, courses or reviews for Trevor Brown yet.")).toBeInTheDocument();
    expect(within(main()).queryByRole("navigation", { name: "On this page" })).not.toBeInTheDocument();
    expect(within(main()).queryAllByRole("region")).toEqual([]);
    const figures = within(screen.getByRole("list", { name: "Ratings at a glance" })).getAllByRole("listitem");
    expect(figures.map((figure) => figure.textContent)).toEqual(["UW FlowNo ratings there yet.", "RateMyProfessorsNo ratings there yet."]);
  });
});

describe("offline (G-26)", () => {
  it("says under the head how old the ratings and reviews are", async () => {
    onTestFinished(() => onlineManager.setOnline(true));
    await openProfessor(7243, "Trevor Brown");
    act(() => onlineManager.setOnline(false));
    const strips = screen.getAllByText(/^You’re offline\./);
    expect(strips).toHaveLength(1);
    expect(strips[0]).toHaveTextContent(/^You’re offline\. Showing ratings and reviews as they were at \d\d:\d\d\. /);
  });
});
