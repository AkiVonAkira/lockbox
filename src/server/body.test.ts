import { describe, expect, test } from "bun:test";

import { readUpTo } from "./body";

const post = (body: BodyInit, headers?: HeadersInit) => new Request("http://localhost:3000/", { method: "POST", body, headers });

/** A body sent in pieces, so it declares no length. */
const chunked = (chunk: string, count: number) => {
  let sent = 0;
  const pull = (c: ReadableStreamDefaultController<Uint8Array>) =>
    sent++ < count ? c.enqueue(new TextEncoder().encode(chunk)) : c.close();
  return { body: new ReadableStream<Uint8Array>({ pull }), sent: () => sent };
};

describe("readUpTo", () => {
  test("a body within the limit comes back whole, with or without a declared length", async () => {
    expect(await readUpTo(post('{"pin":"é"}'), 1024)).toBe('{"pin":"é"}');
    expect(await readUpTo(post(chunked("abc", 3).body), 9)).toBe("abcabcabc");
    expect(await readUpTo(new Request("http://localhost:3000/"), 9)).toBe("");
  });

  test("a body over the limit is refused, and one without a length is not read to its end", async () => {
    expect(await readUpTo(post("x".repeat(1025)), 1024)).toBeNull();
    expect(await readUpTo(post("x", { "content-length": "2000" }), 1024)).toBeNull();
    const long = chunked("x".repeat(100), 10_000);
    expect(await readUpTo(post(long.body), 1024)).toBeNull();
    expect(long.sent()).toBeLessThan(100);
  });
});
