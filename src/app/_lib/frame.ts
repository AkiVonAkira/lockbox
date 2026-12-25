/**
 * Builds the document for one framed HTML item, as T3's html_render frames it
 * (packages/shared/src/htmlRender.ts in t3code): the theme as CSS variables on :root, T3's base
 * stylesheet, and a script that reports the page's height so the frame fits it. Pages written for
 * T3 read those variables with fallbacks, so they render here as they did in the thread. The colors
 * are Stillwater's, Lockbox's own theme, under T3's names.
 */

const VARIABLES: Record<string, string> = {
  "--background": "#1d2021",
  "--foreground": "#ebdbb2",
  "--muted": "#222526",
  "--muted-foreground": "#8f8f99",
  "--card": "#222526",
  "--card-foreground": "#ebdbb2",
  "--popover": "#1a1c1d",
  "--popover-foreground": "#ebdbb2",
  "--secondary": "#3c3836",
  "--secondary-foreground": "#ebdbb2",
  "--border": "#3c3836",
  "--input": "#3c3836",
  "--ring": "#5aa8b4",
  "--primary": "#5aa8b4",
  "--primary-foreground": "#1d2021",
  "--accent": "#5aa8b4",
  "--accent-foreground": "#1d2021",
  "--accent-surface": "#2a3436",
  "--accent-surface-foreground": "#ebdbb2",
  "--destructive": "#f44747",
  "--destructive-foreground": "#ff6b6b",
  "--destructive-surface": "#3a1d1d",
  "--warning": "#d9c679",
  "--warning-foreground": "#e6d690",
  "--warning-surface": "#3a3520",
  "--success": "#10b981",
  "--success-foreground": "#34d399",
  "--info": "#3b82f6",
  "--info-foreground": "#60a5fa",
  "--code-background": "#1a1c1d",
  "--code-foreground": "#ebdbb2",
  "--chart-1": "#5aa8b4",
  "--chart-2": "#fbbf24",
  "--chart-3": "#c084fc",
  "--chart-4": "#fb7185",
  "--chart-5": "#a3e635",
  "--chart-6": "#2dd4bf",
  "--radius": "0.625rem",
  "--font-sans": '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
  "--font-mono": '"SF Mono", "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace',
};

// The frame is as tall as its page, so only the sideways scrollbar shows: it is the one sign that a wide page goes on.
const BASE_CSS =
  "html{background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}" +
  "html::-webkit-scrollbar{width:0;height:8px}html::-webkit-scrollbar-thumb{background:var(--muted-foreground);border-radius:4px}" +
  "@supports not selector(::-webkit-scrollbar){html{scrollbar-width:thin}}body{margin:0}code,kbd,pre,samp{font-family:var(--font-mono)}";

/** The message a frame posts to the viewer with its content height. */
export const HEIGHT_MESSAGE = "lockbox/height";

/**
 * The message the viewer posts to ask a frame for its height again. A server-rendered frame can load
 * and report before React attaches its listener, so those reports are lost and the frame keeps its
 * starting height.
 */
export const MEASURE_MESSAGE = "lockbox/measure";

/** The frame's height until its page reports one, for an item that names none. */
export const DEFAULT_HEIGHT = 600;

/**
 * The script in every frame. It reports the page's height and opens http(s) links in a new tab
 * rather than inside the frame.
 *
 * The frame is as tall as its page, so a page sized to its viewport would chase its own height. The
 * script gives such a page a fixed viewport to be sized to instead: it rewrites vh, svh, lvh, and dvh
 * lengths, and percentage heights on the root element, to pixels of a screen "screen" tall. Every
 * other percentage height hangs off the root's.
 *
 * It cannot rewrite a style sheet from another origin, or a height the page's script works out from
 * its window. For those it tells the frame's own resizes from the page's changes. A height that moves
 * with the frame, or up to twice in the REACT ms after it, is a reaction: it grows the frame at most
 * FOLLOW times in a row. After that the frame catches up when the page has been still for REACT ms, so
 * real content that came in that time is not cut, and waits twice as long each time, CATCH times at
 * most. The last one only grows, so a page that flips between two heights ends at the taller. Any other
 * change is the page's own, and is always reported.
 */
export const frameScript = (screen: number) => String.raw`(function(){
var FOLLOW=4,REACT=300,CATCH=3,SCREEN=${screen},last,sent,width,viewport,resized=-REACT,moves=0,follows=0,catches=0,still,timer,seen=new WeakMap();
function px(v,unit){return v.replace(unit,function(m,n){return n*SCREEN/100+"px";});}
function pinStyle(s,root){for(var i=0;i<s.length;i++){var p=s[i],v=s.getPropertyValue(p),n=px(v,/(-?\d*\.?\d+)[sld]?vh\b/gi);if(root&&(p==="height"||p==="min-height"))n=px(n,/(\d*\.?\d+)%/g);if(n!==v)s.setProperty(p,n,s.getPropertyPriority(p));}}
function isRoot(q){try{return !!q&&document.documentElement.matches(q);}catch(e){return false;}}
function pinRules(rules){for(var i=0;i<rules.length;i++){var r=rules[i];if(r.style)pinStyle(r.style,isRoot(r.selectorText));if(r.cssRules)pinRules(r.cssRules);if(r.styleSheet)pinSheet(r.styleSheet);}}
function pinSheet(s){var rules;try{rules=s.cssRules;}catch(e){return;}if(!rules||seen.get(s)===rules.length)return;seen.set(s,rules.length);pinRules(rules);}
function pin(){var i,l=document.styleSheets;for(i=0;i<l.length;i++)pinSheet(l[i]);l=document.adoptedStyleSheets||[];for(i=0;i<l.length;i++)pinSheet(l[i]);l=document.querySelectorAll('[style*="vh" i]');for(i=0;i<l.length;i++)pinStyle(l[i].style,false);pinStyle(document.documentElement.style,true);}
function measure(){var r=document.documentElement,b=document.body,top=r.getBoundingClientRect(),v=r.scrollHeight;if(v<=r.clientHeight){v=top.height;if(b)v=Math.max(v,b.getBoundingClientRect().top-top.top+b.scrollHeight);}return Math.ceil(v+innerHeight-r.clientHeight);}
function send(v){sent=v;parent.postMessage({type:${JSON.stringify(HEIGHT_MESSAGE)},height:v},"*");}
function catchUp(){if(last>sent||last<sent&&catches<CATCH-1){catches++;send(last);}}
function report(){pin();var v=measure(),now=performance.now(),own=last===undefined||innerWidth!==width,withFrame=!own&&innerHeight!==viewport;width=innerWidth;viewport=innerHeight;if(withFrame){resized=now;moves=0;}if(v===last)return;last=v;clearTimeout(still);if(own||!withFrame&&(now-resized>REACT||++moves>2)){follows=catches=0;}else if(withFrame&&v<=sent)return;else if(++follows>FOLLOW){if(catches<CATCH)still=setTimeout(catchUp,REACT<<catches);return;}send(v);}
function soon(){if(!timer)timer=setTimeout(function(){timer=0;report();},50);}
window.addEventListener("message",function(e){if(e.source===parent&&e.data&&e.data.type===${JSON.stringify(MEASURE_MESSAGE)}){last=undefined;report();}});
window.addEventListener("resize",report);
["load","click","input","transitionend","animationend"].forEach(function(t){document.addEventListener(t,soon,true);});
if(window.MutationObserver)new MutationObserver(soon).observe(document,{subtree:true,childList:true,characterData:true,attributes:true});
if(window.ResizeObserver){var o=new ResizeObserver(report);o.observe(document.documentElement);document.addEventListener("DOMContentLoaded",function(){if(document.body)o.observe(document.body);});}
document.addEventListener("DOMContentLoaded",report);window.addEventListener("load",report);
document.addEventListener("click",function(e){var l=e.target&&e.target.closest&&e.target.closest("a[href]");if(l&&/^https?:/i.test(l.href)){l.target="_blank";l.rel="noopener noreferrer";}},true);
})();`;

// The page's own later :root rules still win over the variables.
const headFor = (screen: number) =>
  '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  `<style>:root{color-scheme:dark;${Object.entries(VARIABLES)
    .map(([k, v]) => `${k}:${v};`)
    .join("")}}${BASE_CSS}</style><script>${frameScript(screen)}</script>`;

/**
 * Comments and raw-text elements blanked to the same length, so a `<head>` inside a script string or
 * a comment is never taken for the real one and offsets still line up.
 */
const blankNonMarkup = (html: string) =>
  html.replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title|template|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, (m) =>
    " ".repeat(m.length),
  );

/**
 * The offset just past the first `<name>` or `<name ...>` open tag, or -1. A linear scan: only the
 * first start can match, because a `>` after any later start is also after the first one. A regex
 * like `<head(?:\s[^>]*)?>` rescans from every start and is quadratic on `<head ` repeated.
 */
const openTagEnd = (scan: string, name: string) => {
  const start = new RegExp(`<${name}(?=[\\s>])`, "i").exec(scan);
  if (!start) return -1;
  const close = scan.indexOf(">", start.index + name.length + 1);
  return close === -1 ? -1 : close + 1;
};

/**
 * The page with Lockbox's head inserted first, so the page's own styles come after and win. `screen` is
 * the height, in pixels, that the page's viewport units and root percentages stand for.
 */
export function frameDocument(html: string, screen = DEFAULT_HEIGHT): string {
  const insert = headFor(screen);
  const scan = blankNonMarkup(html);
  const head = openTagEnd(scan, "head");
  if (head !== -1) return html.slice(0, head) + insert + html.slice(head);
  const root = openTagEnd(scan, "html");
  if (root !== -1) return `${html.slice(0, root)}<head>${insert}</head>${html.slice(root)}`;
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  if (doctype) return `${html.slice(0, doctype[0].length)}<head>${insert}</head>${html.slice(doctype[0].length)}`;
  return `<!doctype html><head>${insert}</head>${html}`;
}

/** A height a frame reported, if `data` is one. */
export function readHeight(data: unknown): number | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const { type, height } = data as Record<string, unknown>;
  return type === HEIGHT_MESSAGE && typeof height === "number" && Number.isFinite(height) && height > 0 ? height : undefined;
}
