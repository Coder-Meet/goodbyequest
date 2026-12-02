/**
 * jsdom's `File` has no `arrayBuffer()` or `stream()`, so Node's `fetch` cannot read one, and a
 * request whose `FormData` body holds one never finishes. In a browser the problem does not exist.
 * The test setup therefore wraps `fetch` so a `FormData` body is first encoded into the same
 * multipart bytes a browser would send.
 */

function readBytes(file: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(new Uint8Array(reader.result));
      else reject(new Error("FileReader did not produce bytes."));
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed."));
    reader.readAsArrayBuffer(file);
  });
}

const quoted = (value: string) => value.replaceAll('"', "%22").replaceAll("\r", "%0D").replaceAll("\n", "%0A");

/** RFC 7578 encoding of a form, as browsers write it. */
async function encodeMultipart(form: FormData): Promise<{ body: Uint8Array; contentType: string }> {
  const boundary = `----gq-test-${Math.random().toString(16).slice(2)}`;
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  for (const [name, value] of form.entries()) {
    if (typeof value === "string") {
      chunks.push(encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${quoted(name)}"\r\n\r\n${value}\r\n`));
    } else {
      const type = value.type === "" ? "application/octet-stream" : value.type;
      chunks.push(
        encoder.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${quoted(name)}"; filename="${quoted(value.name)}"\r\nContent-Type: ${type}\r\n\r\n`),
        await readBytes(value),
        encoder.encode("\r\n"),
      );
    }
  }
  chunks.push(encoder.encode(`--${boundary}--\r\n`));
  const body = new Uint8Array(chunks.reduce((length, chunk) => length + chunk.length, 0));
  chunks.reduce((offset, chunk) => {
    body.set(chunk, offset);
    return offset + chunk.length;
  }, 0);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

/** Wraps `fetch` so `FormData` bodies are sent as encoded bytes. Returns the function that undoes it. */
export function sendFormDataAsBytes(): () => void {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (!(init?.body instanceof FormData)) return original(input, init);
    const { body, contentType } = await encodeMultipart(init.body);
    const headers = new Headers(init.headers);
    headers.set("Content-Type", contentType);
    return original(input, { ...init, headers, body });
  };
  return () => {
    globalThis.fetch = original;
  };
}
