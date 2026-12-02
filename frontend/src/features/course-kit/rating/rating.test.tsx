import { render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { routerFutureFlags } from "@/app/router";
import { CourseCodeLink } from "../course/CourseCodeLink";
import { CourseMiniCard } from "../course/CourseMiniCard";
import { RatingBadge } from "./RatingBadge";
import { RatingBar } from "./RatingBar";

describe("RatingBadge (CO-20 to CO-22)", () => {
  it("prints one decimal in mono and gives its name, number and word to pointer and screen reader", () => {
    render(<RatingBadge kind="liked" value={3.94} />);
    expect(screen.getByText("3.9")).toHaveClass("font-mono");
    expect(screen.getByText("Liked 3.9 of 5 · Mixed")).toHaveClass("sr-only");
    expect(screen.getByTitle("Liked 3.9 of 5 · Mixed")).toBeInTheDocument();
  });

  it("calls the liked score 'Liked', never 'Prof' (CO-21)", () => {
    render(<RatingBadge kind="liked" value={4.3} layout="stacked" />);
    expect(screen.getByText("Liked")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("Prof");
  });

  it("prints a dash for a rating nobody has given, never 0.0", () => {
    render(<RatingBadge kind="easy" value={0} />);
    expect(screen.getByText("–")).toBeInTheDocument();
    expect(screen.getByText("Easy · No ratings yet")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("0.0");
  });

  it("puts the rating’s first letter before it on a phone’s course row", () => {
    const { container } = render(<RatingBadge kind="useful" value={3.5} layout="short" />);
    expect(container.firstElementChild).toHaveTextContent(/^U3\.5Useful 3\.5 of 5 · Useful$/);
  });
});

describe("RatingBar (CD-06, CD-07)", () => {
  it("draws an ink bar filled to value/5, the number, and the level as slots and a word", () => {
    const { container } = render(<RatingBar kind="easy" value={2.6} />);
    expect(screen.getByText("Easy")).toBeInTheDocument();
    expect(screen.getByText("2.6")).toBeInTheDocument();
    expect(screen.getByText("On the hard side")).toBeInTheDocument();
    expect(container.querySelector<HTMLElement>(".bg-foreground")?.style.width).toBe("52%");
    expect(container.querySelectorAll("i.bg-current")).toHaveLength(1);
  });

  it("uses the same three names everywhere and a word for each level", () => {
    render(
      <>
        <RatingBar kind="liked" value={4.3} />
        <RatingBar kind="useful" value={4.9} />
      </>,
    );
    expect(screen.getByText("Well liked")).toBeInTheDocument();
    expect(screen.getByText("Very useful")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(/Ease|Usefulness/);
  });

  it("says 'No ratings yet' instead of drawing an empty bar", () => {
    const { container } = render(<RatingBar kind="liked" value={null} />);
    expect(screen.getByText("No ratings yet")).toBeInTheDocument();
    expect(container.querySelector(".bg-foreground")).toBeNull();
  });
});

function renderAt(ui: ReactElement) {
  const router = createMemoryRouter(
    [
      { path: "/", element: ui },
      { path: "/app/courses/:courseId", element: <p>Course page</p> },
    ],
    { future: routerFutureFlags },
  );
  render(<RouterProvider router={router} future={{ v7_startTransition: true }} />);
  return router;
}

describe("CourseCodeLink (CO-23)", () => {
  it("is a real link, encoded once, that the keyboard reaches and opens", async () => {
    const router = renderAt(<CourseCodeLink courseId="CS 135" />);
    const link = screen.getByRole("link", { name: "CS 135" });
    expect(link).toHaveAttribute("href", "/app/courses/CS%20135");
    await userEvent.tab();
    expect(link).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(router.state.location.pathname).toBe("/app/courses/CS%20135");
    expect(await screen.findByText("Course page")).toBeInTheDocument();
  });

  it("encodes a code with a % exactly once", () => {
    renderAt(<CourseCodeLink courseId="100%" />);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/app/courses/100%25");
  });
});

describe("CourseMiniCard", () => {
  const cs341 = { id: "CS 341", title: "Algorithms", breadth: "Applied Science", ratings: { liked: 4.3, easy: 2.6, useful: 4.9 } };

  it("shows the code, breadth, title, the three ratings and 'View details'", () => {
    renderAt(<CourseMiniCard course={cs341} />);
    const card = screen.getByRole("article", { name: "CS 341 Algorithms" });
    expect(card).toHaveTextContent("Applied Science");
    expect(screen.getByText("Liked 4.3 of 5 · Well liked")).toBeInTheDocument();
    expect(screen.getByText("Easy 2.6 of 5 · On the hard side")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "View details of CS 341" })).toHaveAttribute("href", "/app/courses/CS%20341");
  });

  it("stays honest with sparse data: no breadth, no title, no ratings", () => {
    renderAt(<CourseMiniCard course={{ id: "CS 102W", title: null, breadth: null, ratings: { liked: null, easy: 0, useful: null } }} />);
    expect(screen.getByText("No title posted")).toBeInTheDocument();
    expect(screen.getAllByText("–")).toHaveLength(3);
  });
});
