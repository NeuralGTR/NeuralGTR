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

/** Runs in the page. Self-contained: it is sent as source text, so it may use nothing from outside. */
function pageOverlay(cmd: OverlayCommand, glideMs: number): void {
  const KEY = "__neuralgtrOverlay";
  type Parts = { host: HTMLElement; glow: HTMLElement; cursor: HTMLElement; ripple: HTMLElement; x: number; y: number };
  const w = window as unknown as Record<string, Parts | undefined>;
  let o = w[KEY];
  if (cmd.type === "remove") {
    o?.host.remove();
    w[KEY] = undefined;
    return;
  }
  if (!o || !o.host.isConnected) {
    const host = document.createElement("neuralgtr-overlay");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText = "all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; display: block;";
    const root = host.attachShadow({ mode: "closed" });
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    root.innerHTML = `<style>
      :host { all: initial; }
      .glow { position: fixed; inset: 0; pointer-events: none; border-radius: 0;
        box-shadow: inset 0 0 0 2px rgba(47, 107, 255, 0.85), inset 0 0 28px 6px rgba(47, 107, 255, 0.35);
        opacity: 0; transition: opacity 0.25s ease; ${reduce ? "" : "animation: breathe 2.4s ease-in-out infinite;"} }
      .glow.on { opacity: 1; }
      .cursor { position: fixed; left: 0; top: 0; pointer-events: none; opacity: 0; display: flex; align-items: flex-start; gap: 4px;
        transition: transform ${reduce ? 0 : glideMs}ms cubic-bezier(0.22, 0.8, 0.3, 1), opacity 0.2s ease; will-change: transform; }
      .cursor.on { opacity: 1; }
      .cursor svg { width: 22px; height: 22px; filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.35)); }
      .tag { margin-top: 16px; font: 600 11px/1 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; color: #fff;
        background: #2f6bff; border-radius: 999px; padding: 4px 7px; white-space: nowrap; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3); }
      .ripple { position: fixed; left: 0; top: 0; width: 34px; height: 34px; margin: -17px 0 0 -17px; border-radius: 50%;
        border: 2px solid rgba(47, 107, 255, 0.9); pointer-events: none; opacity: 0; }
      .ripple.go { animation: ripple 0.5s ease-out; }
      @keyframes breathe { 50% { box-shadow: inset 0 0 0 2px rgba(47, 107, 255, 0.6), inset 0 0 18px 3px rgba(47, 107, 255, 0.22); } }
      @keyframes ripple { from { opacity: 1; transform: scale(0.3); } to { opacity: 0; transform: scale(1.4); } }
    </style>
    <div class="glow"></div>
    <div class="ripple"></div>
    <div class="cursor"><svg viewBox="0 0 24 24"><path d="M4 2.5 19.5 12l-6.6 1.6 3.9 7-2.9 1.5-3.8-7.1L5 19.4Z" fill="#2f6bff" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg><span class="tag">NeuralGTR</span></div>`;
    document.documentElement.appendChild(host);
    const q = (s: string) => root.querySelector(s) as HTMLElement;
    // The cursor starts near the middle of the page, so its first glide is visible.
    o = { host, glow: q(".glow"), cursor: q(".cursor"), ripple: q(".ripple"), x: innerWidth / 2, y: innerHeight / 2 };
    o.cursor.style.transform = `translate(${o.x}px, ${o.y}px)`;
    w[KEY] = o;
  }
  if (cmd.type === "hide-for-shot") {
    o.host.style.visibility = "hidden";
    return;
  }
  o.host.style.visibility = "visible";
  o.glow.classList.add("on");
  if (cmd.type === "move") {
    const parts = o;
    parts.x = cmd.x;
    parts.y = cmd.y;
    parts.cursor.classList.add("on");
    // The arrow's tip is at (4, 2.5) in its 22px box.
    parts.cursor.style.transform = `translate(${cmd.x - 4}px, ${cmd.y - 2.5}px)`;
    if (cmd.click)
      setTimeout(() => {
        parts.ripple.style.left = `${cmd.x}px`;
        parts.ripple.style.top = `${cmd.y}px`;
        parts.ripple.classList.remove("go");
        void parts.ripple.offsetWidth;
        parts.ripple.classList.add("go");
      }, glideMs);
  }
}

/** The expression for Runtime.evaluate that applies `cmd` in the page. */
export function overlayExpression(cmd: OverlayCommand): string {
  return `(${pageOverlay.toString()})(${JSON.stringify(cmd)}, ${GLIDE_MS})`;
}
