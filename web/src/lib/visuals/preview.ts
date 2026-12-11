/**
 * Live preview of code GTR wrote (HTML, SVG, Mermaid) and of artifacts Code shared (also Markdown and pictures,
 * docs/product/desktop.md#artifacts): a tiny store the code blocks and artifact cards write to and the preview panel
 * reads, plus the sandboxed document the panel renders.
 */
import { cdnUrl } from "@/lib/cdn";
import { useSyncExternalStore } from "react";

export type PreviewLang = "html" | "svg" | "mermaid" | "markdown" | "image";

export interface Preview {
  lang: PreviewLang;
  /** The source; for `image`, a data URL. */
  code: string;
  /** Shown in the panel's header instead of "Preview" (an artifact's name). */
  title?: string;
}

/** Mermaid loaded inside the preview frame (sandboxed, from the library mirror: lib/cdn.ts). */
export const MERMAID_URL = cdnUrl("npm/mermaid@12.2.0/dist/mermaid.esm.min.mjs");

/** The previewable kind of a fenced block, if any. */
export function previewLang(lang: string | undefined, code: string): PreviewLang | null {
  const l = (lang ?? "").toLowerCase();
  if (l === "html" || l === "htm") return "html";
  if (l === "svg" || ((l === "xml" || l === "") && /^\s*<svg[\s>]/i.test(code))) return "svg";
  if (l === "mermaid" || l === "mmd") return "mermaid";
  return null;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The `srcdoc` of the preview frame. */
export function previewDocument({ lang, code }: Preview, dark: boolean): string {
  const base = `<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`;
  const center = `<style>html,body{margin:0;min-height:100vh}body{display:grid;place-items:center;background:${
    dark ? "#1b1b1b" : "#fff"
  };color:${dark ? "#eee" : "#111"};font-family:system-ui,sans-serif}svg{max-width:100%;height:auto}</style>`;
  if (lang === "html") return /<html[\s>]|<!doctype/i.test(code) ? code : `<!doctype html>${base}${code}`;
  if (lang === "svg") return `<!doctype html>${base}${center}${code}`;
  // A picture is only ever a data URL of an image (a shared artifact); anything else shows nothing.
  if (lang === "image") return `<!doctype html>${base}${center}${/^data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]*$/.test(code) ? `<img alt="" src="${code}" style="max-width:100%;height:auto">` : ""}`;
  // Markdown is drawn by the panel itself (components/chat/preview-panel.tsx); as a document, it is plain text.
  if (lang === "markdown") return `<!doctype html>${base}<pre style="white-space:pre-wrap;font-family:system-ui,sans-serif;padding:16px">${escapeHtml(code)}</pre>`;
  return `<!doctype html>${base}${center}<pre class="mermaid">${escapeHtml(code)}</pre>
<script type="module">import mermaid from "${MERMAID_URL}";
mermaid.initialize({ startOnLoad: false, theme: "${dark ? "dark" : "default"}" });
try { await mermaid.run(); } catch (e) { document.body.textContent = "Diagram error: " + (e?.message ?? e); }</script>`;
}

/**
 * The `srcdoc` of a diagram drawn inline in a reply (Mermaid or SVG): transparent, sized to
 * its content, and reporting its height and the drawn SVG to the parent (by `id`) so the
 * frame can grow to fit and offer "Download SVG". Same sandbox as the panel.
 */
export function inlineDocument({ lang, code }: Preview, dark: boolean, id: string): string {
  // The frame's color-scheme must match the page's, or the browser paints it opaque white.
  const head = `<!doctype html><meta charset="utf-8"><meta name="color-scheme" content="${dark ? "dark" : "light"}"><style>html,body{margin:0;background:transparent;color-scheme:${
    dark ? "dark" : "light"
  };color:${dark ? "#ececec" : "#0d0d0d"};font-family:system-ui,sans-serif}#v{padding:16px;box-sizing:border-box;text-align:center}#v svg{display:block;margin:0 auto;max-width:100%;height:auto}#v pre{margin:0}</style>`;
  const report = `const id=${JSON.stringify(id)};const send=()=>{const s=document.querySelector("#v svg");parent.postMessage({neuralgtrDiagram:id,height:Math.ceil(document.documentElement.getBoundingClientRect().height),svg:s?s.outerHTML:""},"*")};new ResizeObserver(send).observe(document.body);`;
  if (lang === "svg") return `${head}<div id="v">${code}</div><script>${report}send();</script>`;
  return `${head}<div id="v"><pre class="mermaid">${escapeHtml(code)}</pre></div>
<script type="module">${report}import mermaid from "${MERMAID_URL}";
mermaid.initialize({ startOnLoad: false, theme: "${dark ? "dark" : "default"}", securityLevel: "strict" });
try { await mermaid.run(); } catch (e) { parent.postMessage({ neuralgtrDiagram: id, error: String(e?.message ?? e) }, "*"); }
send();</script>`;
}

let current: Preview | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function openPreview(p: Preview) {
  current = p;
  emit();
}

export function closePreview() {
  current = null;
  emit();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The open preview (null when the panel is closed). */
export const usePreview = () =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
