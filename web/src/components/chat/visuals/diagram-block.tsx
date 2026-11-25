"use client";

import { useEffect, useId, useRef, useState } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { useIsDark } from "@/hooks/use-is-dark";
import { inlineDocument, openPreview, type PreviewLang } from "@/lib/visuals/preview";
import { downloadText } from "@/lib/visuals/visuals";

import { toolBtn, VisualFrame } from "./visual-frame";

/**
 * A Mermaid diagram or SVG drawn right in the reply. It renders in a sandboxed frame
 * (scripts, no same-origin), like the preview panel, so drawn code can't reach the app.
 * While the reply is still streaming the code shows instead, since half a diagram fails.
 */
export function DiagramBlock({ lang, code, streaming }: { lang: Extract<PreviewLang, "svg" | "mermaid">; code: string; streaming: boolean }) {
  const dark = useIsDark();
  const id = useId();
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(160);
  const [svg, setSvg] = useState("");
  const [error, setError] = useState("");
  const [showCode, setShowCode] = useState(false);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow || e.data?.neuralgtrDiagram !== id) return;
      if (typeof e.data.error === "string") setError(e.data.error);
      if (typeof e.data.height === "number") setHeight(Math.min(1200, Math.max(60, e.data.height)));
      if (typeof e.data.svg === "string" && e.data.svg) setSvg(e.data.svg);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [id]);

  const label = lang === "mermaid" ? (code.trim().split(/\s/)[0] || "diagram").replace(/-v\d$/, "") : "svg";
  return (
    <VisualFrame
      label={lang === "mermaid" ? `diagram · ${label}` : "illustration"}
      actions={
        <>
          <button type="button" aria-pressed={showCode} onClick={() => setShowCode((s) => !s)} className={toolBtn}>
            Code
          </button>
          <button type="button" onClick={() => openPreview({ lang, code })} className={toolBtn} title="Open large in the preview panel">
            Expand
          </button>
          {svg && (
            <button type="button" onClick={() => downloadText("diagram.svg", svg, "image/svg+xml")} className={toolBtn} title="Download SVG">
              SVG
            </button>
          )}
          <CopyButton text={code} className={toolBtn} />
        </>
      }
    >
      {streaming ? (
        <div className="px-4 py-3 text-sm text-muted">Drawing {lang === "mermaid" ? "diagram" : "illustration"}…</div>
      ) : (
        <>
          {error && <div className="px-4 pt-3 text-sm text-danger">Diagram error: {error.split("\n")[0]}</div>}
          {!error && (
            <iframe
              ref={frame}
              key={dark ? "d" : "l"}
              title={lang === "mermaid" ? "Diagram" : "Illustration"}
              sandbox="allow-scripts"
              srcDoc={inlineDocument({ lang, code }, dark, id)}
              style={{ height }}
              className="block w-full border-0 bg-transparent"
            />
          )}
        </>
      )}
      {(showCode || error) && !streaming && (
        <pre className="m-0! max-h-80 overflow-auto border-t border-border bg-code px-4 py-3 font-mono text-xs">{code}</pre>
      )}
    </VisualFrame>
  );
}
