/** A File that reports `size` without allocating that many bytes. */
export function fakeFile(name: string, type: string, size = 1000): File {
  const file = new File(["x"], name, { type, lastModified: 1_700_000_000_000 });
  Object.defineProperty(file, "size", { value: size });
  return file;
}
