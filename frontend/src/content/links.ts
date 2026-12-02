const BUY_ME_A_COFFEE_ID = "coursematch";

export const links = {
  contactEmail: "meet@goodbyequest.com",
  github: "https://github.com/Coder-Meet",
  linkedin: "https://www.linkedin.com/in/mp518",
  quest: "https://quest.pecs.uwaterloo.ca/",
  buyMeACoffeeId: BUY_ME_A_COFFEE_ID,
  buyMeACoffee: `https://buymeacoffee.com/${BUY_ME_A_COFFEE_ID}`,
} as const;

/** `mailto:` link to the contact address, with an optional subject line. */
export function contactMailto(subject?: string): string {
  const query = subject === undefined ? "" : `?subject=${encodeURIComponent(subject)}`;
  return `mailto:${links.contactEmail}${query}`;
}

/** UW Flow page for a course code: "CS 135" gives https://uwflow.com/course/cs135. */
export function uwflowCourseUrl(courseCode: string): string {
  return `https://uwflow.com/course/${encodeURIComponent(courseCode.replace(/\s+/g, "").toLowerCase())}`;
}
