import { describe, expect, it } from "vitest";
import packageJson from "../../package.json";
import { brand } from "./brand";
import { contactMailto, links, uwflowCourseUrl } from "./links";

describe("brand", () => {
  it("shows the version that was built", () => {
    expect(brand.version).toBe(packageJson.version);
  });
});

describe("links", () => {
  it("builds the UW Flow address from a course code", () => {
    expect(uwflowCourseUrl("CS 135")).toBe("https://uwflow.com/course/cs135");
    expect(uwflowCourseUrl("  FR  424A ")).toBe("https://uwflow.com/course/fr424a");
  });

  it("builds a mailto link, encoding the subject", () => {
    expect(contactMailto()).toBe("mailto:meet@goodbyequest.com");
    expect(contactMailto("Usage limit & more")).toBe("mailto:meet@goodbyequest.com?subject=Usage%20limit%20%26%20more");
  });

  it("points at Quest’s real address (SC-47)", () => {
    // Pinned on purpose: a near miss such as quest.pse.uwaterloo.ca does not resolve.
    expect(links.quest).toBe("https://quest.pecs.uwaterloo.ca/");
  });

  it("keeps the Buy Me a Coffee page on its existing id", () => {
    expect(links.buyMeACoffee).toBe("https://buymeacoffee.com/coursematch");
  });
});
