import { describe, expect, test } from "bun:test";

import { frameScript, readHeight } from "./frame";

type Declaration = { selectorText: string; style: ReturnType<typeof declarations> };

/** The part of CSSStyleDeclaration the frame script uses. */
function declarations(values: Record<string, string>) {
  const names = Object.keys(values);
  return {
    ...names,
    length: names.length,
    values,
    getPropertyValue: (name: string) => values[name] ?? "",
    getPropertyPriority: () => "",
    setProperty: (name: string, value: string) => void (values[name] = value),
  };
}

const rule = (selectorText: string, values: Record<string, string>): Declaration => ({ selectorText, style: declarations(values) });

/**
 * Runs the frame script against a page whose height is `layout(viewport height)`, in a viewer that
 * gives the frame whatever height it reports. With `handler`, the page works its height out in its own
 * resize handler, after the script's. Stops when neither side has more to do, or at 50 rounds.
 */
function framed(layout: (viewport: number) => number, { rules = [] as Declaration[], screen = 600, handler = false } = {}) {
  let clock = 0;
  let timers: { at: number; run: () => void }[] = [];
  /** Moves the clock and runs what falls due. */
  const wait = (ms: number) => {
    clock += ms;
    const due = timers.filter((t) => t.at <= clock);
    timers = timers.filter((t) => t.at > clock);
    due.forEach((t) => t.run());
  };
  const listeners: Record<string, (() => void)[]> = {};
  const listen = (type: string, run: () => void) => void (listeners[type] ??= []).push(run);
  const fire = (type: string) => listeners[type]?.forEach((run) => run());
  const reported: number[] = [];
  const page = { innerWidth: 390, innerHeight: screen, handled: screen, layout };
  const box = () => ({ top: 0, height: page.layout(handler ? page.handled : page.innerHeight) });
  const documentElement = {
    style: declarations({}),
    matches: (selector: string) => selector === "html",
    getBoundingClientRect: box,
    get scrollHeight() {
      return Math.max(page.innerHeight, box().height);
    },
    get clientHeight() {
      return page.innerHeight;
    },
  };
  const scope = {
    performance: { now: () => clock },
    setTimeout(run: () => void, ms: number) {
      const timer = { at: clock + ms, run };
      timers.push(timer);
      return timer;
    },
    clearTimeout: (timer: unknown) => void (timers = timers.filter((t) => t !== timer)),
    get innerWidth() {
      return page.innerWidth;
    },
    get innerHeight() {
      return page.innerHeight;
    },
    parent: { postMessage: (data: unknown) => void reported.push(readHeight(data)!) },
    document: { documentElement, body: null, styleSheets: [{ cssRules: rules }], querySelectorAll: () => [], addEventListener: listen },
    window: { addEventListener: listen },
  };
  // The script reads its window's globals, so `with` stands in for one.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval, @typescript-eslint/no-unsafe-call
  new Function("scope", `with (scope) { ${frameScript(screen)} }`)(scope);
  listeners.change = listeners.DOMContentLoaded!;
  const settle = () => {
    for (let round = 0; round < 50 && (page.innerHeight !== reported.at(-1) || timers.length); round++) {
      if (page.innerHeight === reported.at(-1)) wait(300);
      if (page.innerHeight === reported.at(-1)) continue;
      page.innerHeight = reported.at(-1) ?? page.innerHeight;
      fire("resize");
      page.handled = page.innerHeight;
      fire("change");
    }
    return page.innerHeight;
  };
  fire("load");
  return {
    height: settle(),
    reported,
    change(next: (viewport: number) => number, after = 1000) {
      wait(after);
      page.layout = next;
      fire("load");
      return settle();
    },
    /** Grows the page every `ms`, while the viewer keeps up. */
    steps(heights: number[], ms: number) {
      for (const height of heights) {
        wait(ms);
        page.layout = () => height;
        fire("change");
        if (page.innerHeight !== reported.at(-1)) {
          page.innerHeight = reported.at(-1)!;
          fire("resize");
        }
      }
      return settle();
    },
  };
}

describe("frame script", () => {
  test("a page gets its full height, and keeps it when it grows or shrinks", () => {
    const page = framed(() => 1400);
    expect(page.height).toBe(1400);
    // More steps than the script follows for a page that chases its frame.
    for (let height = 1500; height <= 3000; height += 100) expect(page.change(() => height)).toBe(height);
    expect(page.change(() => 700)).toBe(700);
  });

  test("viewport units and root percentages are pinned to the screen", () => {
    const rules = [
      rule(".hero", { "min-height": "100vh", height: "calc(50dvh - 10px)", width: "50%" }),
      rule("html", { height: "100%", width: "100%" }),
      rule("body", { height: "100%", "max-height": "10.5svh" }),
    ];
    framed(() => 800, { rules, screen: 900 });
    expect(rules.map((r) => r.style.values)).toEqual([
      { "min-height": "900px", height: "calc(450px - 10px)", width: "50%" },
      { height: "900px", width: "100%" },
      { height: "100%", "max-height": "94.5px" },
    ]);
  });

  test("a page that grows in quick steps ends at its full height, however many there are", () => {
    for (let count = 1; count <= 40; count++) {
      const heights = Array.from({ length: count }, (_, i) => 700 + i * 50);
      for (const ms of [16, 80, 200]) expect(framed(() => 640).steps(heights, ms)).toBe(heights.at(-1)!);
    }
  });

  test("a page that changes again right after its quick steps still fits its frame", () => {
    const quick = [700, 800, 900, 1000, 1100, 1200];
    for (const next of [1600, 650]) {
      const page = framed(() => 640);
      expect(page.steps(quick, 100)).toBe(1200);
      expect(page.change(() => next, 100)).toBe(next);
    }
    expect(framed(() => 640).steps([...quick, 650], 100)).toBe(650);
  });

  test("a page whose resize handler flips it between two heights ends at the taller", () => {
    expect(framed((viewport) => (viewport > 600 ? 500 : 900), { handler: true }).height).toBe(900);
  });

  test.each([false, true])("a page that chases its frame settles, and still shows what it adds (own resize handler: %p)", (handler) => {
    const page = framed((viewport) => viewport + 48, { handler });
    expect(page.height).toBeLessThan(1100);
    const grown = page.change((viewport) => Math.max(viewport, 2400) + 48);
    expect(grown).toBeGreaterThanOrEqual(2448);
    expect(grown).toBeLessThan(3000);
  });

  test("a page that gets shorter in a taller frame does not make it flip between two heights", () => {
    const page = framed((viewport) => (viewport > 600 ? 500 : 900));
    expect(page.height).toBe(900);
    expect(page.reported).toEqual([900]);
  });
});
