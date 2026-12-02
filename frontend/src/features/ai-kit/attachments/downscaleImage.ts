/**
 * Makes a large image smaller before it is uploaded (map 4.5, BE-06): the server passes an image to
 * the AI as base64 text, so a 10 MB photo becomes about 13 MB of JSON, sent through the proxy twice.
 * Images over 2,000 px on their long edge or 1.5 MB are redrawn to fit 2,000 px and saved as JPEG.
 * GIFs are left alone (redrawing would stop an animation), and so is anything that fails to decode
 * or would come out no smaller: the server then gets the original, as it would have anyway.
 */

export const IMAGE_LIMITS = { maxEdge: 2000, maxBytes: 1.5 * 1024 * 1024 } as const;

const JPEG_QUALITY = 0.85;

export interface DecodedImage {
  width: number;
  height: number;
  release: () => void;
}

/** Decoding and encoding, kept apart so the rules can be tested without a browser's canvas. */
export interface ImageCodec<Image extends DecodedImage> {
  decode: (file: Blob) => Promise<Image>;
  encodeJpeg: (image: Image, width: number, height: number) => Promise<Blob | null>;
}

interface BitmapImage extends DecodedImage {
  bitmap: ImageBitmap;
}

const browserCodec: ImageCodec<BitmapImage> = {
  async decode(file) {
    const bitmap = await createImageBitmap(file);
    return { bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
  },
  encodeJpeg(image, width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (context === null) return Promise.resolve(null);
    // JPEG has no transparency: a transparent screenshot is laid on white, as it shows on paper.
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(image.bitmap, 0, 0, width, height);
    return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
  },
};

/** The size that keeps the proportions and fits the long edge within `maxEdge`. Never larger. */
export function fittedSize(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

function jpegName(name: string): string {
  const dot = name.lastIndexOf(".");
  return `${dot === -1 ? name : name.slice(0, dot)}.jpg`;
}

/** Same as `downscaleImage`, with the decoding and encoding given (tests pass a fake). */
export async function downscaleWith<Image extends DecodedImage>(file: File, codec: ImageCodec<Image>): Promise<File> {
  if (file.type === "image/gif" || /\.gif$/i.test(file.name)) return file;
  let image: Image;
  try {
    image = await codec.decode(file);
  } catch {
    return file;
  }
  try {
    const size = fittedSize(image.width, image.height, IMAGE_LIMITS.maxEdge);
    if (size.width === image.width && file.size <= IMAGE_LIMITS.maxBytes) return file;
    const smaller = await codec.encodeJpeg(image, size.width, size.height);
    if (smaller === null || smaller.size >= file.size) return file;
    return new File([smaller], jpegName(file.name), { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return file;
  } finally {
    image.release();
  }
}

export function downscaleImage(file: File): Promise<File> {
  return downscaleWith(file, browserCodec);
}
