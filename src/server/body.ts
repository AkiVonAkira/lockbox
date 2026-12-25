/** The largest unlock body, in bytes. A PIN is at most 64 characters, so a real one is far smaller. */
export const UNLOCK_BODY_BYTES = 1024;

/** The largest upload, in bytes: a share's pages as JSON. */
export const MAX_UPLOAD_BYTES = 20_000_000;

/** Whether the request says up front that its body is larger than `limit`, so it can be refused unread. */
export const declaresOver = (headers: Headers, limit: number) => Number(headers.get("content-length") ?? 0) > limit;

/** The body as text, or null once it passes `limit` bytes. Counts what arrives: a chunked body declares no length. */
export async function readUpTo(request: Request, limit: number): Promise<string | null> {
  if (declaresOver(request.headers, limit)) return null;
  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
    size += part.value.byteLength;
    if (size > limit) {
      await reader?.cancel();
      return null;
    }
    chunks.push(part.value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** The body as JSON, null inside when it does not parse, or null when it is over `limit` bytes. */
export async function readJson(request: Request, limit: number): Promise<{ json: unknown } | null> {
  const text = await readUpTo(request, limit);
  if (text === null) return null;
  try {
    return { json: JSON.parse(text) };
  } catch {
    return { json: null };
  }
}
