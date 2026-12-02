import { forwardRef } from "react";
import { Link, type LinkProps } from "react-router-dom";
import { routes } from "@/app/routes";
import { cn } from "@/lib/cn";

export interface CourseCodeLinkProps extends Omit<LinkProps, "to" | "children"> {
  /** The course code as the data gives it: "CS 135". */
  courseId: string;
  /** What the link says; the code by default. */
  children?: LinkProps["children"];
}

/**
 * A link to a course's page (CO-23, CD-25): a real link that keyboards reach and open, whose address
 * encodes the code exactly once (`/app/courses/CS%20135`). The code is set in mono, never broken, and
 * turns to the link colour when pointed at.
 */
export const CourseCodeLink = forwardRef<HTMLAnchorElement, CourseCodeLinkProps>(({ courseId, children, className, ...props }, ref) => (
  <Link
    ref={ref}
    to={routes.course(courseId)}
    className={cn("whitespace-nowrap font-mono text-data font-medium tabular transition-colors duration-fast ui-hover:text-link", className)}
    {...props}
  >
    {children ?? courseId}
  </Link>
));
CourseCodeLink.displayName = "CourseCodeLink";
