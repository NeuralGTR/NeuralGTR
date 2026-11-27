/**
 * What the user sees in a tab while NeuralGTR works in it (docs/product/browser-extension.md#while-it-works): a soft
 * glow around the page and NeuralGTR's own cursor, which glides to each point it clicks or points at. background.ts
 * runs `overlayExpression` in the page over the debugger it already has attached.
 *
 * It is only a picture: a closed shadow root on <html> (outside <body>, so page text reads leave it out), hidden from
 * the accessibility tree, and `pointer-events: none`, so it never takes a click or changes what the page reports at a
 * point. A page can still remove it; nothing depends on it being there.
 */

export type OverlayCommand =
  | { type: "show" }
  /** Glide the cursor to (x, y) in viewport pixels; `click` adds a ripple where it lands. */
  | { type: "move"; x: number; y: number; click?: boolean }
  /** Out of sight for a screenshot, back after it. */
  | { type: "hide-for-shot" }
  | { type: "unhide" }
  | { type: "remove" };

/** How long the cursor takes to glide, so the user can follow it; background.ts waits this long before clicking. */
export const GLIDE_MS = 420;

/**
 * Runs in the page. Self-contained: it is sent as source text, so it may use nothing from outside.
 *
 * Built with DOM calls, inline styles and the Web Animations API only: no `innerHTML` and no `<style>`, which pages
 * with Trusted Types or a strict style-src (YouTube, Google, GitHub) refuse, and the overlay then never appeared.
 */
function pageOverlay(cmd: OverlayCommand, glideMs: number): void {
  const KEY = "__neuralgtrOverlay";
  type Parts = { host: HTMLElement; glow: HTMLElement; cursor: HTMLElement; ripple: HTMLElement; breathe: Animation | null; x: number; y: number };
  const w = window as unknown as Record<string, Parts | undefined>;
  let o = w[KEY];
  if (cmd.type === "remove") {
    o?.breathe?.cancel();
    o?.host.remove();
    w[KEY] = undefined;
    return;
  }
  const BLUE = "47, 107, 255";
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const div = (css: string) => {
    const d = document.createElement("div");
    d.style.cssText = css;
    return d;
  };
  if (!o || !o.host.isConnected) {
    o?.breathe?.cancel();
    const host = document.createElement("neuralgtr-overlay");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; display: block; contain: strict;";
    const root = host.attachShadow({ mode: "closed" });
    const glow = div(
      `position: fixed; inset: 0; pointer-events: none; opacity: 0; transition: opacity 0.25s ease; ` +
        `box-shadow: inset 0 0 0 3px rgba(${BLUE}, 0.9), inset 0 0 32px 8px rgba(${BLUE}, 0.38);`,
    );
    const ripple = div(
      `position: fixed; left: 0; top: 0; width: 34px; height: 34px; margin: -17px 0 0 -17px; border-radius: 50%; ` +
        `border: 2px solid rgba(${BLUE}, 0.9); pointer-events: none; opacity: 0; box-sizing: border-box;`,
    );
    const cursor = div(
      `position: fixed; left: 0; top: 0; pointer-events: none; opacity: 0; display: flex; align-items: flex-start; gap: 4px; ` +
        `transition: transform ${reduce ? 0 : glideMs}ms cubic-bezier(0.22, 0.8, 0.3, 1), opacity 0.2s ease; will-change: transform;`,
    );
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", "22");
    svg.setAttribute("height", "22");
    svg.style.cssText = "display: block; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.35));";
    const path = document.createElementNS(NS, "path");
    path.setAttribute("d", "M4 2.5 19.5 12l-6.6 1.6 3.9 7-2.9 1.5-3.8-7.1L5 19.4Z");
    path.setAttribute("fill", "#2f6bff");
    path.setAttribute("stroke", "#fff");
    path.setAttribute("stroke-width", "1.6");
    path.setAttribute("stroke-linejoin", "round");
    svg.append(path);
    const tag = document.createElement("span");
    tag.textContent = "NeuralGTR";
    tag.style.cssText =
      `margin-top: 16px; font: 600 11px/1 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #fff; ` +
      `background: #2f6bff; border-radius: 999px; padding: 4px 7px; white-space: nowrap; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);`;
    cursor.append(svg, tag);
    root.append(glow, ripple, cursor);
    document.documentElement.appendChild(host);
    const breathe = reduce
      ? null
      : glow.animate(
          [
            { boxShadow: `inset 0 0 0 3px rgba(${BLUE}, 0.9), inset 0 0 32px 8px rgba(${BLUE}, 0.38)` },
            { boxShadow: `inset 0 0 0 2px rgba(${BLUE}, 0.6), inset 0 0 18px 3px rgba(${BLUE}, 0.22)` },
            { boxShadow: `inset 0 0 0 3px rgba(${BLUE}, 0.9), inset 0 0 32px 8px rgba(${BLUE}, 0.38)` },
          ],
          { duration: 2400, iterations: Infinity, easing: "ease-in-out" },
        );
    // The cursor starts near the middle of the page, so it is seen from the first step and its first glide shows.
    o = { host, glow, cursor, ripple, breathe, x: innerWidth / 2, y: innerHeight / 2 };
    cursor.style.transition = "none";
    cursor.style.transform = `translate(${o.x - 4}px, ${o.y - 2.5}px)`;
    void cursor.offsetWidth;
    cursor.style.transition = `transform ${reduce ? 0 : glideMs}ms cubic-bezier(0.22, 0.8, 0.3, 1), opacity 0.2s ease`;
    w[KEY] = o;
  }
  if (cmd.type === "hide-for-shot") {
    o.host.style.visibility = "hidden";
    return;
  }
  o.host.style.visibility = "visible";
  o.glow.style.opacity = "1";
  o.cursor.style.opacity = "1";
  if (cmd.type === "move") {
    const parts = o;
    parts.x = cmd.x;
    parts.y = cmd.y;
    // The arrow's tip is at (4, 2.5) in its 22px box.
    parts.cursor.style.transform = `translate(${cmd.x - 4}px, ${cmd.y - 2.5}px)`;
    if (cmd.click)
      setTimeout(() => {
        parts.ripple.style.left = `${cmd.x}px`;
        parts.ripple.style.top = `${cmd.y}px`;
        parts.ripple.animate(
          [
            { opacity: 1, transform: "scale(0.3)" },
            { opacity: 0, transform: "scale(1.4)" },
          ],
          { duration: 500, easing: "ease-out" },
        );
      }, reduce ? 0 : glideMs);
  }
}

/** The expression for Runtime.evaluate that applies `cmd` in the page. */
export function overlayExpression(cmd: OverlayCommand): string {
  return `(${pageOverlay.toString()})(${JSON.stringify(cmd)}, ${GLIDE_MS})`;
}
