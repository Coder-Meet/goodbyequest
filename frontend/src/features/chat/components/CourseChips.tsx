import { type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, useEffect, useId, useRef, useState } from "react";
import { ChevronDownIcon } from "@/components/common/icons";
import type { CourseSummary } from "@/domain/course";
import { CourseCodeLink, CourseMiniCard } from "@/features/course-kit";
import { cn } from "@/lib/cn";

/** Below this much room under a chip, its preview opens above it instead. */
const PREVIEW_ROOM_PX = 320;

/**
 * One course chip (CH-36, CH-37; spec e, Message): the code as a link to the course, inside the
 * app. Pointing at it or reaching it by keyboard opens a 280px preview, whose "View details" is
 * the next stop for Tab. On touch the first tap opens the preview and the second follows the link,
 * so a student can read it first; the preview docks above the composer on a phone.
 */
function CourseChip({ course }: { course: CourseSummary }) {
  const previewId = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const [above, setAbove] = useState(false);
  // The pointer that pressed the chip: a touch must not count as keyboard focus or a hover.
  const pressedWith = useRef<string | null>(null);

  const show = () => {
    const rect = wrap.current?.getBoundingClientRect();
    setAbove(rect !== undefined && rect.bottom > 0 && window.innerHeight - rect.bottom < PREVIEW_ROOM_PX);
    setOpen(true);
  };

  // A tap elsewhere closes a preview a tap opened, also where tapping a link does not focus it.
  useEffect(() => {
    if (!open) return;
    const close = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Node && wrap.current?.contains(event.target) !== true) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [open]);

  const onPointerEnter = (event: PointerEvent) => {
    if (event.pointerType === "mouse") show();
  };
  const onPointerLeave = (event: PointerEvent) => {
    if (event.pointerType === "mouse") setOpen(false);
  };
  const onFocus = () => {
    if (pressedWith.current === null) show();
  };
  const onBlur = (event: FocusEvent) => {
    if (event.relatedTarget instanceof Node && wrap.current?.contains(event.relatedTarget) === true) return;
    pressedWith.current = null;
    setOpen(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || !open) return;
    event.stopPropagation();
    setOpen(false);
  };
  const onChipClick = (event: MouseEvent) => {
    const firstTap = pressedWith.current !== null && pressedWith.current !== "mouse" && !open;
    pressedWith.current = null;
    if (!firstTap) return;
    event.preventDefault();
    show();
  };

  return (
    <span
      ref={wrap}
      className="relative inline-flex"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    >
      <CourseCodeLink
        courseId={course.id}
        aria-describedby={previewId}
        onPointerDown={(event) => {
          pressedWith.current = event.pointerType;
        }}
        onClick={onChipClick}
        className={cn(
          "inline-flex h-8 items-center gap-2 rounded border border-input bg-card pl-2.5 pr-2 text-data font-semibold text-foreground max-tablet:h-11 max-tablet:px-3",
          "ui-hover:border-input-hover ui-hover:bg-muted",
          open && "border-input-hover bg-muted text-link",
        )}
      >
        {course.id}
        <ChevronDownIcon size={16} className={cn("text-muted-foreground transition-transform duration-base ease-settle", open && "translate-y-0.5")} />
      </CourseCodeLink>
      <div
        id={previewId}
        data-state={open ? "open" : "closed"}
        // Closed, it takes no room at all: hanging below the last chip of an answer, even an
        // invisible box would lengthen the scrolling <main> and lift the sticky composer off its foot.
        className={cn(
          "absolute left-0 z-20 shadow-float",
          above ? "bottom-[calc(100%+6px)]" : "top-[calc(100%+6px)]",
          "max-tablet:fixed max-tablet:inset-x-4 max-tablet:bottom-[calc(theme(spacing.tabbar)+env(safe-area-inset-bottom)+12px)] max-tablet:top-auto",
          open ? "animate-rise" : "hidden",
        )}
      >
        <CourseMiniCard course={course} className="max-tablet:w-full" />
      </div>
    </span>
  );
}

/** "Courses in this answer" and a chip for each (CH-13: only the courses the answer names). */
export function CourseChips({ courses }: { courses: readonly CourseSummary[] }) {
  if (courses.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <span className="text-small text-muted-foreground">Courses in this answer</span>
      {courses.map((course) => (
        <CourseChip key={course.id} course={course} />
      ))}
    </div>
  );
}
