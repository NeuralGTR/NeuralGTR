"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { PlusIcon, TrashIcon } from "@/components/ui/icons";
import { loadHooks, saveUserHooks, type CodeHook } from "@/lib/agent/sessions";

import { input, secondaryBtn } from "./settings-controls";

const EVENTS: CodeHook["event"][] = ["after_tool", "before_tool", "turn_end"];

const EXAMPLES: CodeHook[] = [
  { event: "after_tool", tools: ["edit_file", "write_file", "multi_edit"], command: 'npx --no-install eslint "$NEURALGTR_FILE"' },
  { event: "turn_end", command: "npm test --silent" },
];

type Row = { event: CodeHook["event"]; tools: string; command: string; timeout: string };
const toRow = (h: CodeHook): Row => ({ event: h.event, tools: (h.tools ?? []).join(", "), command: h.command, timeout: h.timeout ? String(h.timeout) : "" });
const toHook = (r: Row): CodeHook => {
  const tools = r.tools
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const timeout = Number(r.timeout);
  return {
    event: r.event,
    command: r.command.trim(),
    ...(tools.length && r.event !== "turn_end" ? { tools } : {}),
    ...(r.timeout.trim() && timeout > 0 ? { timeout } : {}),
  };
};

/**
 * Your hooks in Settings → Code (docs/product/desktop.md#hooks): saved to ~/.neuralgtr/hooks.json, used in every
 * project. The desktop app checks the list when it is saved. A project's own hooks are in its .neuralgtr/hooks.json.
 */
export function HooksEditor() {
  const t = useTranslations("settings.hooks");
  const eventLabels: Record<CodeHook["event"], string> = { after_tool: t("events.afterTool"), before_tool: t("events.beforeTool"), turn_end: t("events.turnEnd") };
  const [rows, setRows] = useState<Row[] | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void loadHooks().then(
      (h) => {
        if (!live) return;
        const r = h.user.map(toRow);
        setRows(r);
        setSaved(JSON.stringify(r));
        if (h.userError) setError(`~/.neuralgtr/hooks.json: ${h.userError} Saving here replaces it.`);
      },
      (e: unknown) => live && (setRows([]), setError(e instanceof Error ? e.message : String(e))),
    );
    return () => {
      live = false;
    };
  }, []);

  if (!rows) return <p className="text-sm text-muted">{t("loading")}</p>;
  const dirty = JSON.stringify(rows) !== saved;
  const change = (i: number, c: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...c } : r)));
  const save = async () => {
    setError(null);
    setNote(null);
    try {
      const back = (await saveUserHooks(rows.filter((r) => r.command.trim()).map(toHook))).map(toRow);
      setRows(back);
      setSaved(JSON.stringify(back));
      setNote(t("savedNote"));
    } catch (e) {
      setError((e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, ""));
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {rows.length === 0 && <p className="text-sm text-muted">{t("noneYetAddOne")}</p>}
      {rows.map((r, i) => (
        <div key={i} className="flex flex-col gap-2 rounded-xl border border-border p-3">
          <div className="flex items-center gap-2">
            <select
              value={r.event}
              onChange={(e) => change(i, { event: e.target.value as CodeHook["event"] })}
              aria-label={t("hookWhen", { n: i + 1 })}
              className="min-w-0 flex-1 rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted"
            >
              {EVENTS.map((ev) => (
                <option key={ev} value={ev}>
                  {eventLabels[ev]}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
              aria-label={t("removeHook", { n: i + 1 })}
              className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-danger"
            >
              <TrashIcon size={15} />
            </button>
          </div>
          {r.event !== "turn_end" && (
            <input
              value={r.tools}
              onChange={(e) => change(i, { tools: e.target.value })}
              placeholder={t("toolsEmptyForAll")}
              aria-label={t("hookTools", { n: i + 1 })}
              className={`${input} font-mono text-[13px]`}
            />
          )}
          <input
            value={r.command}
            onChange={(e) => change(i, { command: e.target.value })}
            placeholder={t("commandEGNpx")}
            aria-label={t("hookCommand", { n: i + 1 })}
            className={`${input} font-mono text-[13px]`}
          />
          <input
            value={r.timeout}
            onChange={(e) => change(i, { timeout: e.target.value.replace(/[^0-9]/g, "") })}
            inputMode="numeric"
            placeholder={t("timeoutInSeconds60")}
            aria-label={t("hookTimeoutInSeconds", { n: i + 1 })}
            className={`${input} sm:w-56`}
          />
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setRows([...rows, { event: "after_tool", tools: "", command: "", timeout: "" }])}
          className={`${secondaryBtn} flex items-center gap-1.5`}
        >
          <PlusIcon size={15} /> {t("addHook")}
        </button>
        {EXAMPLES.map((ex) => (
          <button key={ex.command} type="button" onClick={() => setRows([...rows, toRow(ex)])} className={secondaryBtn}>
            {ex.event === "turn_end" ? t("exampleRunTheTests") : t("exampleFormatEdits")}
          </button>
        ))}
        {dirty && (
          <button type="button" onClick={() => void save()} className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground">
            {t("saveHooks")}
          </button>
        )}
      </div>
      {(error || note) && (
        <p role="status" className={`text-sm ${error ? "text-danger" : "text-muted"}`}>
          {error ?? note}
        </p>
      )}
    </div>
  );
}
