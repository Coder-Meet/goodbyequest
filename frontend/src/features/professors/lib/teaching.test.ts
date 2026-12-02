import { describe, expect, it } from "vitest";
import { buildSection } from "@/test/factories";
import { normalizeSection } from "@/domain/section";
import { sectionsTaughtBy } from "./teaching";

const section = (id: number, professor: string | null) => {
  const raw = buildSection({ id, professor });
  return normalizeSection(raw.id, raw);
};

describe("sectionsTaughtBy", () => {
  it("finds the sections that name the professor, alone or among several, whatever the spacing and case", () => {
    const sections = [section(1, "Trevor Brown"), section(2, "Trevor Brown, Armin Jamshidpey"), section(3, " trevor  BROWN "), section(4, "Armin Jamshidpey")];
    expect(sectionsTaughtBy("Trevor Brown", sections).map((found) => found.classNumber)).toEqual([1, 2, 3]);
  });

  it("matches whole names only, and never a section with nobody posted", () => {
    const sections = [section(1, "Ali Ayub"), section(2, null), section(3, "TBA")];
    expect(sectionsTaughtBy("Ali", sections)).toEqual([]);
    expect(sectionsTaughtBy("Ayub", sections)).toEqual([]);
    expect(sectionsTaughtBy("TBA", sections)).toEqual([]);
  });
});
