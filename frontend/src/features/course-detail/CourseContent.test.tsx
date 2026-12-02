import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, onTestFinished, vi } from "vitest";
import type { RawCourseProfessor } from "@/demo/contract";
import { buildCourse } from "@/test/factories";
import { answerDetail, findLoadedCourse, LOAD_PAGE_CHUNKS_TIMEOUT, loadPageChunks, openCourse, recordRequests, requestsTo } from "./testing/page";

/**
 * What the course page says about a course (map 2.8 CD-06 to CD-11, CD-19 to CD-24; DESIGN-SPEC f
 * Course, m.4): the header and its facts, the description and its one external link, "Not offered",
 * requirements, ratings, professors, reviews and the subject's other courses, each only when the
 * course has it.
 */

const main = () => screen.getByRole("main");
const chapter = (name: string | RegExp) => within(main()).getByRole("region", { name });
/** The header's facts, "Breadth = Applied Science". */
const facts = () =>
  within(screen.getByRole("heading", { level: 1 }).parentElement ?? document.body)
    .getAllByRole("term")
    .map((term) => `${term.textContent} = ${term.nextElementSibling?.textContent}`);
const anchors = () =>
  within(screen.getByRole("navigation", { name: "On this page" }))
    .getAllByRole("link")
    .map((link) => link.textContent);

beforeAll(loadPageChunks, LOAD_PAGE_CHUNKS_TIMEOUT);

describe("the header (CD-06, CD-07)", () => {
  it("prints the code over the title and the facts the course has", async () => {
    openCourse();
    await findLoadedCourse("CS 341");
    expect(screen.getByRole("heading", { level: 1, name: "CS 341 Algorithms" })).toBeInTheDocument();
    // The plan's fact arrives with the schedules, which can answer after the course on a busy machine.
    await waitFor(() =>
      expect(facts()).toEqual([
        "Breadth = Applied Science",
        "Reviews = 737 on UW Flow",
        "Winter 2027 = 4 lectures, 4 tutorials, 1 test",
        // The demo student's active plan (their newest schedule) holds LEC 001 and TUT 101.
        "In Plan A = LEC 001, TUT 101",
      ]),
    );
  });

  it("names the plan on one line, ending a long name in an ellipsis with the whole name in its tooltip (rehearsal rerun, 2026-12-01)", async () => {
    openCourse();
    await findLoadedCourse("CS 341");
    const header = screen.getByRole("heading", { level: 1 }).parentElement ?? document.body;
    const plan = await within(header).findByTitle("In Plan A");
    expect(plan).toHaveTextContent(/^In Plan A$/);
    expect(plan).toHaveClass("block", "truncate");
    expect(plan.closest("dt")).not.toBeNull();
  });

  it("is printed in the course’s colour when the course is in the plan", async () => {
    openCourse();
    await findLoadedCourse("CS 341");
    const hero = screen.getByRole("heading", { level: 1 }).closest("[data-coloured]");
    expect(hero?.getAttribute("style")).toBe("--cf: var(--c1); --cd: var(--c1-deep);");
  });

  it("is plain when the student has no plan yet", async () => {
    openCourse("/app/courses/CS%20341", { scenario: "empty" });
    await findLoadedCourse("CS 341");
    expect(screen.getByRole("heading", { level: 1 }).closest("[data-coloured]")).toBeNull();
    expect(facts()).not.toContainEqual(expect.stringMatching(/^In /));
  });

  it("is plain for a course outside the student’s plan, while the courses in it are coloured", async () => {
    const { router } = openCourse();
    await findLoadedCourse("CS 341");
    // The plan has loaded: CS 341, which it holds, takes its colour.
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 }).closest("[data-coloured]")).not.toBeNull());

    await act(() => router.navigate("/app/courses/ECON%20424"));
    await findLoadedCourse("ECON 424");
    expect(screen.getByRole("heading", { level: 1 }).closest("[data-coloured]")).toBeNull();
    expect(facts()).toEqual(["Breadth = Social Science", "Reviews = 6 on UW Flow", "Winter 2027 = Not offered"]);
  });

  it("prints credits when the catalogue has them, and says there are no reviews rather than 0", async () => {
    answerDetail({ course: { credits: 0.5, review_count: 0, rating_liked: null, rating_easy: null, rating_useful: null, breadth_category: null } });
    // A new student, so no plan adds a fact of its own.
    openCourse("/app/courses/CS%20341", { scenario: "empty" });
    await findLoadedCourse("CS 341");
    expect(facts()).toEqual(["Credits = 0.5", "Reviews = None on UW Flow yet", "Winter 2027 = Not offered"]);
    expect(within(main()).queryByRole("region", { name: "Ratings" })).not.toBeInTheDocument();
  });
});

describe("the anchor strip", () => {
  it("lists the chapters the course has and jumps to one without leaving a history entry", async () => {
    const scrolled = vi.fn();
    Element.prototype.scrollIntoView = scrolled;
    onTestFinished(() => {
      Reflect.deleteProperty(Element.prototype, "scrollIntoView");
    });
    const { router } = openCourse();
    await findLoadedCourse("CS 341");
    const strip = screen.getByRole("navigation", { name: "On this page" });
    expect(within(strip).getByRole("link", { name: "Sections 9" })).toHaveAttribute("aria-current", "location");

    // The page handles the jump itself: the browser does not follow the link's #reviews.
    const followed = fireEvent.click(within(strip).getByRole("link", { name: "Reviews 20" }));
    expect(followed).toBe(false);
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled.mock.contexts[0]).toBe(chapter("Student reviews"));
    expect(screen.getByRole("heading", { level: 2, name: "Student reviews" })).toHaveFocus();
    expect(router.state.location.hash).toBe("");
    expect(router.state.historyAction).toBe("POP");
  });

  it("marks the chapter being read: the first, in page order, that crosses the band under the strip", async () => {
    const observers: { callback: IntersectionObserverCallback; options?: IntersectionObserverInit; targets: Element[] }[] = [];
    class FakeIntersectionObserver implements IntersectionObserver {
      readonly root = null;
      readonly rootMargin = "";
      readonly thresholds = [];
      readonly entry: (typeof observers)[number];
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        this.entry = { callback, options, targets: [] };
        observers.push(this.entry);
      }
      observe(target: Element) {
        this.entry.targets.push(target);
      }
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    // Assigned and put back by hand: vi.unstubAllGlobals() would also take away the setup's own stubs.
    const original = Object.getOwnPropertyDescriptor(globalThis, "IntersectionObserver");
    Object.defineProperty(globalThis, "IntersectionObserver", { value: FakeIntersectionObserver, configurable: true, writable: true });
    onTestFinished(() => {
      if (original === undefined) Reflect.deleteProperty(globalThis, "IntersectionObserver");
      else Object.defineProperty(globalThis, "IntersectionObserver", original);
    });
    openCourse();
    await findLoadedCourse("CS 341");
    const band = observers.find((observer) => observer.options?.rootMargin === "-120px 0px -65% 0px");
    if (band === undefined) throw new Error("The strip does not watch the chapters.");
    expect(band.targets.map((target) => target.id)).toEqual(["sections", "requirements", "ratings", "professors", "reviews", "more"]);

    // Entries with only the two fields the strip reads; jsdom has no IntersectionObserver to make real ones.
    const cross = (entries: [string, boolean][]) => {
      act(() => {
        band.callback(
          entries.map(([id, isIntersecting]) => ({ target: chapterById(id), isIntersecting }) as unknown as IntersectionObserverEntry),
          new FakeIntersectionObserver(() => undefined),
        );
      });
    };
    const chapterById = (id: string) => band.targets.find((target) => target.id === id) ?? document.body;
    const current = () => within(screen.getByRole("navigation", { name: "On this page" })).getByRole("link", { current: "location" }).textContent;

    cross([["ratings", true], ["professors", true]]);
    expect(current()).toBe("Ratings");
    cross([["ratings", false]]);
    expect(current()).toBe("Professors4");
    // Leaving the band keeps the last chapter read marked.
    cross([["professors", false]]);
    expect(current()).toBe("Professors4");

    // The last chapter is too short to reach the band, so the end of the page marks it; leaving the end gives the band back.
    cross([["reviews", true]]);
    // On a phone the strip itself scrolls sideways, and is then at the end of its own height: a swipe along it is not the end of the page.
    const strip = screen.getByRole("navigation", { name: "On this page" });
    Object.defineProperties(strip, {
      scrollWidth: { value: 673, configurable: true },
      clientWidth: { value: 360, configurable: true },
      scrollLeft: { value: 313, configurable: true },
      scrollHeight: { value: 44, configurable: true },
      clientHeight: { value: 44, configurable: true },
      scrollTop: { value: 0, configurable: true },
    });
    fireEvent.scroll(strip);
    expect(current()).toBe("Reviews20");

    const scroller = main();
    const scrollTo = (scrollTop: number) => {
      Object.defineProperties(scroller, {
        scrollHeight: { value: 3000, configurable: true },
        clientHeight: { value: 800, configurable: true },
        scrollTop: { value: scrollTop, configurable: true },
      });
      fireEvent.scroll(scroller);
    };
    scrollTo(2190);
    expect(current()).toBe("Reviews20");
    scrollTo(2200);
    expect(current()).toBe("More CS courses8");
    scrollTo(1900);
    expect(current()).toBe("Reviews20");
  });
});

describe("links out (CD-08, CD-09)", () => {
  it("links to the course’s UW Flow page in a new tab, and to no UW Calendar page", async () => {
    openCourse();
    const uwFlow = await findLoadedCourse("CS 341");
    expect(uwFlow).toHaveAttribute("href", "https://uwflow.com/course/cs341");
    expect(uwFlow).toHaveAttribute("target", "_blank");
    expect(uwFlow).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.queryByRole("link", { name: /calendar/i })).not.toBeInTheDocument();
  });
});

describe("not offered in the term (CD-10; DESIGN-SPEC m.4)", () => {
  it("says so by the term’s label, offers no sections or seats, and keeps what the course has", async () => {
    const requests = recordRequests();
    openCourse("/app/courses/ECON%20424");
    await findLoadedCourse("ECON 424");

    const banner = chapter("Not offered in Winter 2027");
    expect(banner).toHaveTextContent(
      "UW hasn’t posted any ECON 424 sections for Winter 2027, so there is nothing to add to a schedule or watch. To check Spring 2027, switch the term.",
    );
    expect(within(banner).getByRole("link", { name: "Ask when it last ran" })).toHaveAttribute("href", "/app/chat");
    expect(within(banner).getByRole("link", { name: "Courses offered in Winter 2027" })).toHaveAttribute("href", "/app/courses?offered=1");
    expect(main()).not.toHaveTextContent(/1271/);

    expect(screen.queryByRole("table", { name: /sections/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Refresh/ })).not.toBeInTheDocument();
    expect(requestsTo(requests, "seats")).toEqual([]);
    expect(anchors()).toEqual(["Requirements", "Ratings", "More ECON courses8"]);
  });

  it("says when there is no other term to look in", async () => {
    openCourse("/app/courses/ECON%20424", { scenario: "sparse" });
    await findLoadedCourse("ECON 424");
    expect(chapter("Not offered in Winter 2027")).toHaveTextContent(
      "Winter 2027 is the only term here for now, so there is no other term to check yet.",
    );
  });

  it("is not shown for a course with sections", async () => {
    openCourse();
    await findLoadedCourse("CS 341");
    expect(screen.queryByText(/Not offered/)).not.toBeInTheDocument();
    expect(chapter("9 sections")).toBeInTheDocument();
  });
});

describe("requirements (CD-11)", () => {
  it("shows each kind the calendar text holds under its own label", async () => {
    openCourse();
    await findLoadedCourse("CS 341");
    const requirements = chapter("Requirements");
    expect(within(requirements).getAllByRole("term").map((term) => term.textContent)).toEqual(["Prerequisites", "Antirequisites"]);
    expect(within(requirements).getByText("CS 231, ECE 406")).toBeInTheDocument();
    expect(requirements).not.toHaveTextContent("Antireq:");
  });

  it("is left out, with its anchor, when the course has none", async () => {
    answerDetail({ course: { prerequisites: null, antirequisites: "", corequisites: null } });
    openCourse();
    await findLoadedCourse("CS 341");
    expect(within(main()).queryByRole("region", { name: "Requirements" })).not.toBeInTheDocument();
    expect(anchors()).not.toContain("Requirements");
  });
});

describe("ratings (CD-06, CD-07)", () => {
  it("names each the same way everywhere, draws it out of 5 and says where it sits", async () => {
    openCourse();
    await findLoadedCourse("CS 341");
    const ratings = chapter("Ratings");
    expect(ratings).toHaveTextContent("From 737 UW Flow reviews. Each is out of 5; the word says where it sits.");
    expect(ratings).not.toHaveTextContent("Few reviews");
    expect(ratings).toHaveTextContent("Liked4.3Well liked");
    expect(ratings).toHaveTextContent("Easy2.6On the hard side");
    expect(ratings).toHaveTextContent("Useful4.9Very useful");
    expect(ratings).not.toHaveTextContent(/Ease|Usefulness/);
    const bars = [...ratings.querySelectorAll<HTMLElement>("[style]")].map((bar) => Math.round(Number.parseFloat(bar.style.width)));
    expect(bars).toEqual([86, 52, 98]);
  });

  it.each([
    { reviews: 1, source: "From 1 UW Flow review.", hint: true },
    { reviews: 9, source: "From 9 UW Flow reviews.", hint: true },
    { reviews: 10, source: "From 10 UW Flow reviews.", hint: false },
  ])("calls the ratings a hint under ten reviews ($reviews)", async ({ reviews, source, hint }) => {
    answerDetail({ course: { review_count: reviews } });
    openCourse();
    await findLoadedCourse("CS 341");
    const ratings = chapter("Ratings");
    expect(ratings).toHaveTextContent(`${source} Each is out of 5; the word says where it sits.`);
    expect(ratings.textContent?.includes(" Few reviews, so read them as a hint.")).toBe(hint);
  });
});

describe("professors (CD-19, CD-20, CD-27)", () => {
  /** A professor with a Liked figure missing and RateMyProfessors' -1 for an unknown take-again share. */
  const person = (id: number, name: string): RawCourseProfessor => ({
    id,
    name,
    rating_liked: null,
    rating_clear: 3.5,
    rating_engaging: 3.6,
    uwflow_count: 5,
    rmp_rating: 3.9,
    rmp_difficulty: 3.1,
    rmp_would_take_again: -1,
    courses: [],
  });

  it("links each person to their page and prints their figures, and leaves the placeholder 'Unknown' out", async () => {
    openCourse();
    await findLoadedCourse("CS 341");
    const professors = chapter("Professors");
    expect(professors).toHaveTextContent(
      "Who has taught CS 341, not who teaches it in Winter 2027. Another 111 ratings are not tied to a named instructor, so they are left out here.",
    );
    const table = within(professors).getByRole("table", { name: "Professors who have taught CS 341" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getByRole("link").textContent)).toEqual(["Armin Jamshidpey", "Trevor Brown", "Lap Chi Lau", "Collin Roberts"]);
    expect(within(table).queryByText("Unknown")).not.toBeInTheDocument();
    expect(within(table).getByRole("link", { name: "Trevor Brown" })).toHaveAttribute("href", "/app/professors/7243");

    const [armin, trevor] = rows;
    expect(armin).toHaveTextContent("No RateMyProfessors rating");
    expect(trevor).toHaveTextContent("4.4/5 · difficulty 4.0/5 · 86% would take again");
  });

  it("hides an unknown take-again share and a missing figure, and lists two people with one name (CD-20, CD-27)", async () => {
    answerDetail({ professors: [person(1, "Alex Lee"), person(2, "Alex Lee")] });
    // Rows keyed by name would draw both here too, but React warns of the clash: keys must be ids.
    const errors = vi.spyOn(console, "error");
    openCourse();
    await findLoadedCourse("CS 341");
    expect(errors.mock.calls.flat().join(" ")).not.toMatch(/same key/);
    const rows = within(chapter("Professors")).getAllByRole("row").slice(1);
    expect(rows.map((row) => within(row).getByRole("link").getAttribute("href"))).toEqual(["/app/professors/1", "/app/professors/2"]);
    expect(rows[0]).toHaveTextContent("3.9/5 · difficulty 3.1/5");
    expect(rows[0]).not.toHaveTextContent(/would take again|-1/);
    expect(within(rows[0] ?? document.body).getByTitle("Liked: no ratings yet")).toHaveTextContent("–");
    expect(chapter("Professors")).not.toHaveTextContent("Another");
  });

  it("counts a single rating not tied to a named instructor in the singular (CD-20)", async () => {
    answerDetail({ professors: [person(1, "Alex Lee"), { ...person(2, "Unknown"), uwflow_count: 1 }] });
    openCourse();
    await findLoadedCourse("CS 341");
    expect(chapter("Professors")).toHaveTextContent(
      "Who has taught CS 341, not who teaches it in Winter 2027. Another rating is not tied to a named instructor, so it is left out here.",
    );
    expect(within(chapter("Professors")).getAllByRole("link").map((link) => link.textContent)).toEqual(["Alex Lee"]);
  });
});

describe("student reviews (CD-21, CD-22)", () => {
  it("shows the first six, all of them on request, and six again", async () => {
    const { user } = openCourse();
    await findLoadedCourse("CS 341");
    const reviews = chapter("Student reviews");
    expect(within(reviews).getAllByRole("article")).toHaveLength(6);
    expect(reviews).toHaveTextContent("6 of 20 · from UW Flow");

    await user.click(within(reviews).getByRole("button", { name: "Show all 20 reviews" }));
    expect(within(reviews).getAllByRole("article")).toHaveLength(20);
    expect(reviews).toHaveTextContent("All 20 · from UW Flow");

    await user.click(within(reviews).getByRole("button", { name: "Show 6 reviews" }));
    expect(within(reviews).getAllByRole("article")).toHaveLength(6);
  });

  it("prints each review’s scores on their real 0 to 4 scale and liked in words", async () => {
    openCourse();
    await findLoadedCourse("CS 341");
    const [first, second] = within(chapter("Student reviews")).getAllByRole("article");
    expect(first).toHaveTextContent(/^Instructor not recordedDidn’t like itEasy 2\/4Useful 3\/49 Mar 2026Solid course\./);
    expect(second).toHaveTextContent(/^Trevor BrownLiked itEasy 1\/4Useful 4\/4/);
    expect(second).toHaveTextContent("On the professor. Organised lectures and fair exams. Would take another course with them.");
    expect(chapter("Student reviews")).not.toHaveTextContent(/\/5|👍|👎/);
  });
});

describe("the subject’s other courses (CD-23, CD-24)", () => {
  it("is named for what it is and links every course", async () => {
    openCourse();
    await findLoadedCourse("CS 341");
    const more = chapter("More CS courses");
    expect(more).toHaveTextContent("The first eight in the CS subject, not a recommendation.");
    const links = within(more).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual(["CS 100", "CS 102W", "CS 104W", "CS 105", "CS 106", "CS 114", "CS 115", "CS 116"]);
    expect(links[0]).toHaveAttribute("href", "/app/courses/CS%20100");
    expect(anchors()).toEqual(["Sections9", "Requirements", "Ratings", "Professors4", "Reviews20", "More CS courses8"]);
  });

  it.each([
    { codes: ["CS 135"], note: "The only other CS course in the catalogue, not a recommendation." },
    { codes: ["CS 135", "CS 136", "CS 240"], note: "The other three CS courses in the catalogue, not a recommendation." },
  ])("says when it holds all the subject’s other courses ($codes.length)", async ({ codes, note }) => {
    answerDetail({ related_courses: codes.map((code) => buildCourse({ course_id: code })) });
    openCourse();
    await findLoadedCourse("CS 341");
    const more = chapter("More CS courses");
    expect(more).toHaveTextContent(note);
    expect(within(more).getAllByRole("link").map((link) => link.textContent)).toEqual(codes);
  });
});
