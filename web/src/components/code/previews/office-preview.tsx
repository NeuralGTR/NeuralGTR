"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState, type ReactNode } from "react";

import { excelPreview, slidesPreview, wordPreview, type Block, type Run, type Sheet } from "@/lib/documents/office-preview";
import { TooLarge } from "@/lib/documents/office-xml";

import { Picture } from "./picture-preview";

type Kind = "word" | "excel" | "powerpoint";
type Read = { kind: "word"; doc: ReturnType<typeof wordPreview> } | { kind: "excel"; sheets: Sheet[] } | { kind: "powerpoint"; deck: ReturnType<typeof slidesPreview> } | { kind: "failed"; large: boolean };

function read(kind: Kind, data: Uint8Array): Read {
  try {
    if (kind === "word") return { kind, doc: wordPreview(data) };
    if (kind === "excel") return { kind, sheets: excelPreview(data) };
    return { kind, deck: slidesPreview(data) };
  } catch (e) {
    return { kind: "failed", large: e instanceof TooLarge };
  }
}

/** A Word, Excel or PowerPoint file's text, tables and pictures (lib/documents/office-preview.ts), not its layout. */
export function OfficePreview({ kind, data }: { kind: Kind; data: Uint8Array }) {
  const t = useTranslations("code.filePreview");
  const file = useMemo(() => read(kind, data), [kind, data]);
  if (file.kind === "failed") return <p className="p-4 text-sm text-muted">{file.large ? t("unpacksLarge") : t("unreadable")}</p>;
  if (file.kind === "excel") return <Workbook sheets={file.sheets} />;
  if (file.kind === "word") {
    return (
      <div className="prose-chat p-4 break-words">
        {file.doc.blocks.length ? <Blocks blocks={file.doc.blocks} /> : <p className="text-muted">{t("nothingToShow")}</p>}
        {file.doc.cut && <Cut />}
      </div>
    );
  }
  return (
    <ol className="flex flex-col gap-3 p-4">
      {file.deck.slides.map((blocks, i) => (
        <li key={i} className="rounded-xl border border-border bg-surface p-4">
          <p className="mb-2 text-xs text-muted">{t("slide", { number: i + 1, count: file.deck.slides.length })}</p>
          <div className="prose-chat break-words">
            <Blocks blocks={blocks} />
          </div>
        </li>
      ))}
      {file.deck.cut && <Cut />}
    </ol>
  );
}

function Cut() {
  return <p className="text-sm text-muted">{useTranslations("code.filePreview")("moreInFile")}</p>;
}

function Runs({ runs }: { runs: Run[] }) {
  return runs.map((r, i) => {
    let out: ReactNode = r.text;
    if (r.bold) out = <strong>{out}</strong>;
    if (r.italic) out = <em>{out}</em>;
    if (r.underline) out = <u>{out}</u>;
    if (r.strike) out = <s>{out}</s>;
    return <span key={i}>{out}</span>;
  });
}

function Blocks({ blocks }: { blocks: Block[] }) {
  return blocks.map((b, i) => {
    switch (b.type) {
      case "heading": {
        const Tag = `h${Math.min(b.level, 4)}` as "h1" | "h2" | "h3" | "h4";
        return (
          <Tag key={i}>
            <Runs runs={b.runs} />
          </Tag>
        );
      }
      case "text":
        return (
          <p key={i} className="whitespace-pre-wrap">
            <Runs runs={b.runs} />
          </p>
        );
      case "item":
        return (
          <ul key={i} className="my-1!" style={{ marginLeft: b.level * 18 }}>
            <li className="whitespace-pre-wrap">
              <Runs runs={b.runs} />
            </li>
          </ul>
        );
      case "image":
        return (
          <div key={i} className="my-3">
            <Picture data={b.data} mime={b.mime} alt={b.alt} className="max-w-full rounded-md" />
          </div>
        );
      case "table":
        return (
          <div key={i} className="overflow-x-auto">
            <table>
              <tbody>
                {b.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => (
                      <td key={c} className="align-top">
                        <Blocks blocks={cell} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

/** A column's letters: 0 is A, 26 is AA. */
const letters = (i: number): string => (i >= 26 ? letters(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));

function Workbook({ sheets }: { sheets: Sheet[] }) {
  const t = useTranslations("code.filePreview");
  const [open, setOpen] = useState(0);
  const sheet = sheets[open];
  if (!sheet) return <p className="p-4 text-sm text-muted">{t("nothingToShow")}</p>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {sheets.length > 1 && (
        <div role="tablist" aria-label={t("sheets")} className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-3 py-2">
          {sheets.map((s, i) => (
            <button
              key={i}
              type="button"
              role="tab"
              aria-selected={i === open}
              onClick={() => setOpen(i)}
              className={`min-h-8 shrink-0 rounded-full px-3 text-sm ${i === open ? "bg-hover font-medium" : "text-muted hover:bg-hover hover:text-foreground"}`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {sheet.rows.length ? (
          <table className="border-separate border-spacing-0 text-[13px]">
            <thead>
              <tr>
                <th className="sticky top-0 left-0 z-20 border-r border-b border-border bg-surface" />
                {Array.from({ length: sheet.columns }, (_, i) => (
                  <th key={i} scope="col" className="sticky top-0 z-10 border-r border-b border-border bg-surface px-2 py-1 text-xs font-normal text-muted">
                    {letters(i)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sheet.rows.map((row) => (
                <tr key={row.n}>
                  <th scope="row" className="sticky left-0 z-10 border-r border-b border-border bg-surface px-2 py-1 text-right text-xs font-normal text-muted">
                    {row.n}
                  </th>
                  {Array.from({ length: sheet.columns }, (_, i) => (
                    <td key={i} title={row.cells[i]} className="max-w-64 truncate border-r border-b border-border px-2 py-1 whitespace-pre">
                      {row.cells[i]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="p-4 text-sm text-muted">{t("nothingToShow")}</p>
        )}
        {sheet.cut && (
          <div className="p-4">
            <Cut />
          </div>
        )}
      </div>
    </div>
  );
}
