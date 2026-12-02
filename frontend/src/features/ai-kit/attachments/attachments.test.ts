import { describe, expect, it, vi } from "vitest";
import { type DecodedImage, downscaleWith, fittedSize, IMAGE_LIMITS, type ImageCodec } from "./downscaleImage";
import { ACCEPTED_FILE_TYPES, checkFile, fileKeyOf, MAX_FILE_BYTES } from "./fileRules";
import { fakeFile } from "../testing/files";
import { listNames } from "../text/listNames";
import { rejectionSentence } from "./rejections";

const MB = 1024 * 1024;

describe("checkFile (CH-35, AI-15)", () => {
  it.each([
    ["degree-audit.pdf", "application/pdf", "pdf"],
    ["scan.PNG", "image/png", "image"],
    ["photo.jpeg", "image/jpeg", "image"],
    ["photo.jpg", "image/jpg", "image"],
    ["shot.webp", "image/webp", "image"],
    ["loop.gif", "image/gif", "image"],
    ["audit.pdf", "", "pdf"],
  ] as const)("accepts %s (%j) as %s", (name, type, kind) => {
    expect(checkFile(fakeFile(name, type))).toEqual({ ok: true, kind });
  });

  it.each([
    ["notes.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["archive.zip", "application/zip"],
    ["README", ""],
    ["setup.pdf", "application/x-msdownload"],
    ["image.png", "image/jpeg"],
  ])("refuses %s (%j) for its type", (name, type) => {
    expect(checkFile(fakeFile(name, type))).toEqual({ ok: false, reason: "type" });
  });

  it("refuses a file over 10 MB and an empty one, and takes exactly 10 MB", () => {
    expect(checkFile(fakeFile("scan.png", "image/png", MAX_FILE_BYTES + 1))).toEqual({ ok: false, reason: "size" });
    expect(checkFile(fakeFile("scan.png", "image/png", MAX_FILE_BYTES))).toEqual({ ok: true, kind: "image" });
    expect(checkFile(fakeFile("blank.pdf", "application/pdf", 0))).toEqual({ ok: false, reason: "empty" });
    expect(MAX_FILE_BYTES).toBe(10 * MB);
  });

  it("offers the picker the same six types", () => {
    expect(ACCEPTED_FILE_TYPES).toBe(".pdf,.png,.jpg,.jpeg,.webp,.gif");
  });

  it("prints the type a chip shows", () => {
    expect([fileKeyOf("a.pdf"), fileKeyOf("b.jpeg"), fileKeyOf("c.WebP")]).toEqual(["PDF", "JPG", "WEBP"]);
  });
});

describe("rejection sentences", () => {
  it("lists names the way a sentence does", () => {
    expect([listNames(["a.pdf"]), listNames(["a.pdf", "b.png"]), listNames(["a", "b", "c"])]).toEqual(["a.pdf", "a.pdf and b.png", "a, b and c"]);
  });

  it("says why, in the copy deck’s words", () => {
    expect(rejectionSentence({ reason: "unsupported", names: ["notes.docx"] })).toBe("notes.docx wasn’t attached. PDF, PNG, JPG, WEBP or GIF, up to 10MB.");
    expect(rejectionSentence({ reason: "tooMany", names: ["f.pdf", "g.pdf"] })).toBe("f.pdf and g.pdf weren’t attached. Up to 5 files per message.");
    expect(rejectionSentence({ reason: "empty", names: ["blank.pdf"] })).toBe("blank.pdf wasn’t attached. The file is empty.");
    expect(rejectionSentence({ reason: "duplicate", names: ["a.pdf", "b.pdf"] })).toBe("a.pdf and b.pdf are already attached.");
  });
});

interface FakeImage extends DecodedImage {
  label: string;
}

function fakeCodec(width: number, height: number, encodedSize = 200_000) {
  const release = vi.fn();
  const codec: ImageCodec<FakeImage> = {
    decode: vi.fn(() => Promise.resolve({ width, height, release, label: "decoded" })),
    encodeJpeg: vi.fn(() => Promise.resolve(new Blob([new Uint8Array(encodedSize)], { type: "image/jpeg" }))),
  };
  return { codec, release };
}

describe("downscaleImage (BE-06 fallback)", () => {
  it("keeps an image within 2,000 px and 1.5 MB exactly as it is", async () => {
    const file = fakeFile("small.png", "image/png", MB);
    const { codec, release } = fakeCodec(1600, 900);
    expect(await downscaleWith(file, codec)).toBe(file);
    expect(codec.encodeJpeg).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
  });

  it("redraws a large photo to fit 2,000 px on its long edge, as a JPEG named after it", async () => {
    const file = fakeFile("timetable.png", "image/png", 6 * MB);
    const { codec, release } = fakeCodec(4000, 3000);
    const result = await downscaleWith(file, codec);
    expect(codec.encodeJpeg).toHaveBeenCalledWith(expect.objectContaining({ label: "decoded" }), 2000, 1500);
    expect([result.name, result.type, result.size]).toEqual(["timetable.jpg", "image/jpeg", 200_000]);
    expect(release).toHaveBeenCalledOnce();
  });

  it("re-encodes a heavy image that is already small enough in pixels", async () => {
    const { codec } = fakeCodec(1200, 1800);
    await downscaleWith(fakeFile("scan.jpeg", "image/jpeg", 3 * MB), codec);
    expect(codec.encodeJpeg).toHaveBeenCalledWith(expect.anything(), 1200, 1800);
  });

  it("leaves a GIF alone, so an animation keeps moving", async () => {
    const file = fakeFile("loop.gif", "image/gif", 8 * MB);
    const { codec } = fakeCodec(4000, 4000);
    expect(await downscaleWith(file, codec)).toBe(file);
    expect(codec.decode).not.toHaveBeenCalled();
  });

  it("sends the original when decoding fails, encoding fails, or the copy would not be smaller", async () => {
    const file = fakeFile("odd.png", "image/png", 4 * MB);
    const broken: ImageCodec<FakeImage> = { decode: () => Promise.reject(new Error("bad image")), encodeJpeg: vi.fn() };
    expect(await downscaleWith(file, broken)).toBe(file);

    const failing = fakeCodec(5000, 5000);
    failing.codec.encodeJpeg = () => Promise.resolve(null);
    expect(await downscaleWith(file, failing.codec)).toBe(file);
    expect(failing.release).toHaveBeenCalledOnce();

    const bigger = fakeCodec(5000, 5000, 5 * MB);
    expect(await downscaleWith(file, bigger.codec)).toBe(file);

    const throwing = fakeCodec(5000, 5000);
    throwing.codec.encodeJpeg = () => Promise.reject(new Error("canvas"));
    expect(await downscaleWith(file, throwing.codec)).toBe(file);
    expect(throwing.release).toHaveBeenCalledOnce();
  });

  it("fits sizes without enlarging and without a zero edge", () => {
    expect(fittedSize(4000, 1000, IMAGE_LIMITS.maxEdge)).toEqual({ width: 2000, height: 500 });
    expect(fittedSize(800, 600, 2000)).toEqual({ width: 800, height: 600 });
    expect(fittedSize(100_000, 10, 2000)).toEqual({ width: 2000, height: 1 });
  });
});
