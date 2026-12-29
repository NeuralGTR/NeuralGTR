"use client";

import { useTranslations } from "next-intl";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";

const MAX_PAGES = 500;
/** The most pixels one page or one picture in it takes, so a page made huge can't use up the memory. */
const MAX_PIXELS = 16_000_000;

type State = { status: "reading" } | { status: "open"; doc: PDFDocumentProxy } | { status: "failed"; why: "locked" | "unreadable" };

/**
 * A PDF's pages, each drawn when it comes near the view and let go when it is far. Only pictures of the pages: no
 * links, forms or attachments, and pdf.js runs none of the scripts a PDF can hold.
 */
export function PdfPreview({ data }: { data: Uint8Array }) {
  const t = useTranslations("code.filePreview");
  const [state, setState] = useState<State>({ status: "reading" });
  useEffect(() => {
    let live = true;
    let close = () => {};
    void (async () => {
      const pdfjs = await import("pdfjs-dist");
      if (!live) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      // A copy: pdf.js hands the bytes to its worker and leaves none here.
      const task = pdfjs.getDocument({ data: data.slice(), enableXfa: false, maxImageSize: MAX_PIXELS, verbosity: 0 });
      close = () => void task.destroy();
      const doc = await task.promise;
      if (live) setState({ status: "open", doc });
    })().catch((e: unknown) => {
      if (live) setState({ status: "failed", why: e instanceof Error && e.name === "PasswordException" ? "locked" : "unreadable" });
    });
    return () => {
      live = false;
      close();
    };
  }, [data]);

  if (state.status === "reading") return <p className="p-4 text-sm text-muted">{t("reading")}</p>;
  if (state.status === "failed") return <p className="p-4 text-sm text-muted">{state.why === "locked" ? t("locked") : t("unreadable")}</p>;
  const { doc } = state;
  return (
    <div className="flex flex-col gap-3 bg-surface p-3">
      {Array.from({ length: Math.min(doc.numPages, MAX_PAGES) }, (_, i) => (
        <Page key={i} doc={doc} number={i + 1} />
      ))}
      {doc.numPages > MAX_PAGES && <p className="text-sm text-muted">{t("moreInFile")}</p>}
    </div>
  );
}

function Page({ doc, number }: { doc: PDFDocumentProxy; number: number }) {
  const t = useTranslations("code.filePreview");
  const holder = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(1.414);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const seen = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), { rootMargin: "800px 0px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  useEffect(() => {
    const el = holder.current;
    if (!near || !el) return;
    let live = true;
    let stop = () => {};
    const canvas = document.createElement("canvas");
    void (async () => {
      const page = await doc.getPage(number);
      if (!live) return;
      const base = page.getViewport({ scale: 1 });
      setRatio(Math.min(10, base.height / base.width));
      const wanted = ((el.clientWidth || 600) * (window.devicePixelRatio || 1)) / base.width;
      const viewport = page.getViewport({ scale: Math.min(wanted, Math.sqrt(MAX_PIXELS / (base.width * base.height))) });
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      canvas.className = "block w-full";
      const task = page.render({ canvas, viewport, background: "#fff" });
      stop = () => task.cancel();
      await task.promise;
      if (live) el.replaceChildren(canvas);
      page.cleanup();
    })().catch(() => {}); // cancelled, or a broken page: it stays blank and the rest still show
    return () => {
      live = false;
      stop();
      el.replaceChildren();
    };
  }, [near, doc, number]);

  return <div ref={holder} role="img" aria-label={t("page", { number, count: doc.numPages })} className="overflow-hidden rounded-md border border-border bg-white" style={{ aspectRatio: `1 / ${ratio}` }} />;
}
