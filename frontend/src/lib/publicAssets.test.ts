import { describe, expect, it } from "vitest";
import faviconSvg from "../../public/favicon.svg?raw";
import manifestText from "../../public/site.webmanifest?raw";
import { themeTokens } from "@/styles/tokens";
import { THEME_GROUND } from "./theme";

/**
 * The bytes of a file in public/. The app's TypeScript has no Node types (they would leak into browser
 * code), so this test reaches Node's fs through `process.getBuiltinModule` with the one call it needs.
 */
interface NodeRuntime {
  process: { getBuiltinModule: (name: "node:fs") => { readFileSync: (path: URL) => Uint8Array } };
}
const { readFileSync } = (globalThis as unknown as NodeRuntime).process.getBuiltinModule("node:fs");
// Held in a variable: Vite rewrites `new URL("…", import.meta.url)` into an asset address.
const testFile = import.meta.url;
const publicFile = (name: string) => readFileSync(new URL(`../../public/${name}`, testFile));

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Width and height from a PNG's IHDR chunk, or null when the file is not a PNG. */
function pngSize(data: Uint8Array): { width: number; height: number } | null {
  if (!PNG_SIGNATURE.every((byte, index) => data[index] === byte)) return null;
  const view = new DataView(data.buffer, data.byteOffset);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}

const manifest = JSON.parse(manifestText) as { theme_color: string; background_color: string; icons: ManifestIcon[] };

describe("public assets (G-03, BUG-57)", () => {
  it.each([
    ["favicon-192x192.png", 192, 192],
    ["apple-touch-icon.png", 180, 180],
    ["icon-512.png", 512, 512],
    ["icon-maskable-512.png", 512, 512],
    ["og.png", 1200, 630],
  ])("%s is a real PNG of %ix%i", (name, width, height) => {
    expect(pngSize(publicFile(name))).toEqual({ width, height });
  });

  it("has a real ICO favicon holding PNG frames", () => {
    const data = publicFile("favicon.ico");
    const view = new DataView(data.buffer, data.byteOffset);
    expect([view.getUint16(0, true), view.getUint16(2, true)]).toEqual([0, 1]);
    const count = view.getUint16(4, true);
    expect(count).toBeGreaterThanOrEqual(2);
    const firstImage = view.getUint32(6 + 12, true);
    expect(PNG_SIGNATURE.every((byte, index) => data[firstImage + index] === byte)).toBe(true);
  });

  it("has a vector favicon drawn on the 16 grid that follows the colour scheme", () => {
    expect(faviconSvg).toContain('viewBox="0 0 16 16"');
    expect(faviconSvg).toContain("prefers-color-scheme:dark");
  });

  it("lists an any-purpose icon and a maskable one in the manifest, each a file that exists", () => {
    expect(manifest.icons.some((icon) => icon.purpose === "any")).toBe(true);
    expect(manifest.icons.some((icon) => icon.purpose === "maskable")).toBe(true);
    for (const icon of manifest.icons) {
      const size = pngSize(publicFile(icon.src.slice(1)));
      expect(size, icon.src).not.toBeNull();
      expect(`${size?.width}x${size?.height}`).toBe(icon.sizes);
    }
  });

  it("paints the installed app in the light page ground, the token’s own colour", () => {
    expect(manifest.theme_color).toBe(THEME_GROUND.light);
    expect(manifest.background_color).toBe(THEME_GROUND.light);
    expect(themeTokens("light").get("background")).toBe("42.9 28% 95.1%");
  });
});
