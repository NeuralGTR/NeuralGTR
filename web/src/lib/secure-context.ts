/**
 * Browser APIs that only exist on secure pages (HTTPS or localhost), with fallbacks for a plain-HTTP
 * page such as a self-hosted app opened at http://192.168.x.x:3000 or a Tailscale address. There,
 * `crypto.randomUUID` and `navigator.clipboard` are missing, so calling them directly breaks the app
 * (docs/product/web.md#plain-http-addresses).
 */

/** A random version 4 UUID. `crypto.getRandomValues` works on every page, secure or not. */
export function uuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** Copies text, through a hidden text box on pages without `navigator.clipboard`. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text);
  const box = document.createElement("textarea");
  box.value = text;
  box.setAttribute("readonly", "");
  box.style.position = "fixed";
  box.style.opacity = "0";
  document.body.appendChild(box);
  box.select();
  // execCommand is deprecated but is the only way to copy on a page that isn't secure.
  const ok = document.execCommand("copy");
  box.remove();
  if (!ok) throw new Error("Copy isn't available on this page.");
}
