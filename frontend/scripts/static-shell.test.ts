import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { THEME_GROUND, themeInitScript } from "../src/lib/themeScript";

const html = readFileSync("index.html", "utf8");
const manifestText = readFileSync("public/site.webmanifest", "utf8");

/** Attributes of every `<tag ...>` in index.html. */
function tags(name: string): Record<string, string>[] {
  return [...html.matchAll(new RegExp(`<${name}\\b([^>]*)>`, "g"))].map(([, attributes = ""]) =>
    Object.fromEntries([...attributes.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, key = "", value = ""]) => [key, value])),
  );
}
const meta = (key: string) => tags("meta").find((tag) => tag.name === key || tag.property === key)?.content;

const TITLE = "GoodbyeQuest · Plan your whole term in one place";
const DESCRIPTION = "Search UW courses, check seat counts, read UW Flow reviews where there are some, and lay out your week. Then take the class numbers to Quest.";
const SHARE_DESCRIPTION = "Search UW courses, check seat counts and lay out your week, then take the class numbers to Quest. Free, with no ads and no paid tier.";

describe("index.html (G-02)", () => {
  it("has the product title and description, as the landing prototype words them (lead ruling 13c)", () => {
    expect(html).toContain(`<title>${TITLE}</title>`);
    expect(meta("description")).toBe(DESCRIPTION);
  });

  it("has Open Graph and Twitter tags in the spec's voice, with absolute image URLs", () => {
    expect(meta("og:title")).toBe(TITLE);
    expect(meta("twitter:title")).toBe(TITLE);
    expect(meta("og:description")).toBe(SHARE_DESCRIPTION);
    expect(meta("twitter:description")).toBe(SHARE_DESCRIPTION);
    // The copy deck's banned phrases (DESIGN-SPEC i), in the head and in the manifest an install screen shows.
    expect(html).not.toMatch(/AI-powered|powered by/i);
    expect(manifestText).not.toMatch(/AI-powered|powered by/i);
    expect(meta("og:type")).toBe("website");
    expect(meta("og:url")).toBe("https://www.goodbyequest.com/");
    expect(meta("og:image")).toBe("https://www.goodbyequest.com/og.png");
    expect(existsSync("public/og.png")).toBe(true);
    expect(meta("twitter:card")).toBe("summary_large_image");
    expect(meta("twitter:image")).toBe(meta("og:image"));
  });

  it("colours the browser's own chrome with each theme's page ground", () => {
    const themeColors = tags("meta").filter((tag) => tag.name === "theme-color");
    expect(themeColors).toEqual([
      { name: "theme-color", content: THEME_GROUND.light, media: "(prefers-color-scheme: light)" },
      { name: "theme-color", content: THEME_GROUND.dark, media: "(prefers-color-scheme: dark)" },
    ]);
  });

  it("no longer uses the old product name", () => {
    expect(html).not.toContain("CourseMatch");
  });

  it("links a favicon set (the vector one first), an apple-touch-icon and a manifest, and every file exists", () => {
    const links = tags("link").filter((link) => link.rel !== "preload");
    expect(links.map((link) => link.rel)).toEqual(["icon", "icon", "shortcut icon", "apple-touch-icon", "manifest"]);
    expect(links[0]).toMatchObject({ type: "image/svg+xml", href: "/favicon.svg" });
    for (const link of links) {
      expect(link.href, `${link.rel} must be a local file`).toMatch(/^\//);
      expect(existsSync(`public${link.href}`), `${link.href} is missing from public/`).toBe(true);
    }
  });

  it("preloads the body and code fonts every screen uses, and not the heading face", () => {
    const preloads = tags("link").filter((link) => link.rel === "preload");
    expect(preloads.map((link) => link.href)).toEqual([
      "/fonts/instrument-sans-latin-standard-normal.woff2",
      "/fonts/geist-mono-latin-wght-normal.woff2",
    ]);
    for (const link of preloads) {
      expect(link).toMatchObject({ as: "font", type: "font/woff2" });
      expect(existsSync(`public${link.href}`), `${link.href} is missing from public/`).toBe(true);
    }
    // Font preloads are fetched in CORS mode; without the attribute the browser downloads each twice.
    expect(html.match(/<link rel="preload"[^>]* crossorigin \/>/g)).toHaveLength(2);
  });

  it("puts the saved theme on <html> before the stylesheet, with the app's own script, inline", () => {
    const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(([, body]) => body);
    expect(inline).toEqual([themeInitScript]);
    expect(html.indexOf(themeInitScript)).toBeLessThan(html.indexOf("<style>"));
  });

  it("loads no third-party script, stylesheet or font", () => {
    expect(tags("script")).toEqual([{}, { type: "module", src: "/src/main.tsx" }]);
    expect(html).not.toMatch(/(src|href)="(https?:)?\/\//);
    expect(html).not.toContain("@import");
  });

  it("shows a loading shell inside #root until the app renders, and a no-JavaScript notice", () => {
    expect(html).toMatch(/<div id="root">\s*<p class="boot-shell" role="status">[^<]+<\/p>\s*<\/div>/);
    expect(html).toMatch(/<noscript>[^<]+<\/noscript>/);
  });

  it("styles the page itself before the stylesheet loads: system theme, and no margin around the full-height shell", () => {
    const [, css = ""] = /<style>([\s\S]*?)<\/style>/.exec(html) ?? [];
    const rule = (selector: string) => new RegExp(`(^|})\\s*${selector}\\s*{([^}]*)}`).exec(css.replace(/\/\*[\s\S]*?\*\//g, ""))?.[2];
    expect(rule("html")).toMatch(/color-scheme:\s*light dark;/);
    expect(rule("body")).toMatch(/margin:\s*0;/);
    expect(rule("\\.boot-shell")).toMatch(/min-height:\s*100dvh;/);
  });
});

describe("public files (G-02)", () => {
  it("has a web manifest with the product name that opens standalone, described as the share cards describe it (lead ruling 13c)", () => {
    const manifest: unknown = JSON.parse(manifestText);
    expect(manifest).toMatchObject({ name: "GoodbyeQuest", short_name: "GoodbyeQuest", display: "standalone", description: SHARE_DESCRIPTION });
  });

  it("lets every crawler in", () => {
    const robots = readFileSync("public/robots.txt", "utf8");
    expect(robots).toMatch(/User-agent: \*\s+Allow: \/\s*$/);
    expect(robots).not.toMatch(/Disallow/i);
  });
});

describe("vercel.json (G-01)", () => {
  const config = z
    .object({
      rewrites: z.array(z.object({ source: z.string(), destination: z.string() })),
      headers: z.array(z.object({ source: z.string(), headers: z.array(z.object({ key: z.string(), value: z.string() })) })),
    })
    .parse(JSON.parse(readFileSync("vercel.json", "utf8")));

  it("proxies /api to the backend before the catch-all serves the app, and rewrites nothing else", () => {
    expect(config.rewrites).toEqual([
      { source: "/api/:path*", destination: "https://coursematch-api-p7oyrmxwtq-uc.a.run.app/api/:path*" },
      { source: "/(.*)", destination: "/index.html" },
    ]);
  });

  it("sends the four basic security headers on every path, and no Content-Security-Policy yet", () => {
    expect(config.headers).toHaveLength(1);
    const [everyPath] = config.headers;
    expect(everyPath?.source).toBe("/(.*)");
    expect(Object.fromEntries(everyPath?.headers.map(({ key, value }) => [key, value]) ?? [])).toEqual({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "SAMEORIGIN",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
  });
});
