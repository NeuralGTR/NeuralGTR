"use client";

import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useState } from "react";

import { RefreshIcon, CloseIcon } from "@/components/ui/icons";
import { useShortcuts } from "@/hooks/use-shortcuts";
import { bind, reset, saveShortcuts, shortcutsFor, type ShortcutId } from "@/lib/shortcuts";

import { transition, type Recorder, type RecorderEvent } from "./shortcut-recorder-machine";

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="flex gap-1">
      {keys.map((k, i) => (
        <kbd key={i} className="min-w-7 rounded-lg border border-border bg-surface px-1.5 py-0.5 text-center font-sans text-xs text-muted">
          {k}
        </kbd>
      ))}
    </span>
  );
}

const smallBtn = "min-h-9 rounded-full border border-border px-3 text-xs font-medium hover:bg-hover";
const iconBtn = "flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground sm:size-8";

/** Settings → Keyboard shortcuts: each one is changed by pressing its keys and recording new ones (docs/product/web.md#keyboard-shortcuts). */
export function ShortcutsSettings() {
  const t = useTranslations("shortcuts");
  const { platform, own, labels, show } = useShortcuts();
  const [recorder, setRecorder] = useState<Recorder>({ status: "idle" });
  const [note, setNote] = useState<{ id: ShortcutId; usedBy: ShortcutId } | null>(null);
  const send = (ev: RecorderEvent) => {
    const r = transition(recorder, ev, own, platform);
    setNote(null);
    setRecorder(r.state);
    if (r.save) saveShortcuts(r.save);
  };

  // While it listens, every key is an answer: none reaches the app's own shortcuts, the dialog (Esc) or the browser.
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    // Plain Tab still moves on, so the keyboard is never caught here.
    if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) return send({ type: "cancel" });
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) send({ type: "pressed", key: e });
  });
  const listening = recorder.status === "listening";
  useEffect(() => {
    if (!listening) return;
    const listener = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", listener, true);
    return () => window.removeEventListener("keydown", listener, true);
  }, [listening]);

  const names: Record<ShortcutId, string> = {
    newChat: t("items.newChat"),
    privateChat: t("items.privateChat"),
    searchChats: t("items.searchChats"),
    sidebar: t("items.sidebar"),
    shortcuts: t("items.shortcuts"),
    terminal: t("items.terminal"),
    nextTab: t("items.nextTab"),
    previousTab: t("items.previousTab"),
    newTab: t("items.newTab"),
    closeTab: t("items.closeTab"),
    reopenTab: t("items.reopenTab"),
  };
  const fixed = [
    { keys: [t("keys.enter")], label: t("items.send") },
    { keys: [platform.mac ? "⇧" : t("keys.shift"), t("keys.enter")], label: t("items.newLine") },
    { keys: [t("keys.esc")], label: t("items.stop") },
  ];

  return (
    <div>
      <ul>
        {shortcutsFor(platform).map(({ id }) => {
          const active = recorder.status !== "idle" && recorder.id === id ? recorder : null;
          const keys = labels(id);
          return (
            <li key={id} className="border-b border-border py-1.5 text-sm">
              <div className="flex min-h-10 items-center gap-2">
                <span className="min-w-0 flex-1">{names[id]}</span>
                {own[id] !== undefined && !active && (
                  <button
                    type="button"
                    className={iconBtn}
                    aria-label={t("reset", { name: names[id] })}
                    title={t("resetTitle")}
                    onClick={() => {
                      const r = reset(own, id, platform);
                      if ("usedBy" in r) setNote({ id, usedBy: r.usedBy as ShortcutId });
                      else {
                        setNote(null);
                        saveShortcuts(r);
                      }
                    }}
                  >
                    <RefreshIcon size={14} />
                  </button>
                )}
                {keys.length > 0 && !active && (
                  <button
                    type="button"
                    className={iconBtn}
                    aria-label={t("clear", { name: names[id] })}
                    title={t("clearTitle")}
                    onClick={() => {
                      setNote(null);
                      saveShortcuts(bind(own, id, null, platform));
                    }}
                  >
                    <CloseIcon size={14} />
                  </button>
                )}
                <button
                  type="button"
                  aria-label={t("change", { name: names[id], keys: keys.join(" ") || t("none") })}
                  aria-pressed={active?.status === "listening"}
                  title={t("changeTitle")}
                  onClick={() => send(active ? { type: "cancel" } : { type: "record", id })}
                  onBlur={() => active?.status === "listening" && send({ type: "cancel" })}
                  className={`flex min-h-9 shrink-0 items-center rounded-xl border px-2 ${active ? "border-foreground" : "border-transparent hover:border-border"}`}
                >
                  {active?.status === "listening" ? (
                    <span className="px-1 text-xs">{t("press")}</span>
                  ) : active ? (
                    <Keys keys={show(active.combo)} />
                  ) : keys.length ? (
                    <Keys keys={keys} />
                  ) : (
                    <span className="px-1 text-xs text-muted">{t("none")}</span>
                  )}
                </button>
              </div>
              <div role="status" className="empty:hidden">
                {active?.status === "listening" && active.refused && (
                  <p className="pb-2 text-xs text-danger">
                    {active.refused.why === "reserved" ? t("reserved", { keys: show(active.refused.combo).join(" ") }) : t("needsModifier", { mac: String(platform.mac) })}
                  </p>
                )}
                {active?.status === "conflict" && (
                  <div className="flex flex-wrap items-center gap-2 pb-2">
                    <p className="min-w-0 flex-1 basis-48 text-xs text-muted">{t("conflict", { name: names[active.other] })}</p>
                    <button type="button" className={smallBtn} onClick={() => send({ type: "cancel" })}>
                      {t("keep")}
                    </button>
                    <button type="button" className={smallBtn} onClick={() => send({ type: "take" })}>
                      {t("take")}
                    </button>
                  </div>
                )}
                {note?.id === id && <p className="pb-2 text-xs text-muted">{t("defaultUsed", { name: names[note.usedBy] })}</p>}
              </div>
            </li>
          );
        })}
        {fixed.map((s) => (
          <li key={s.label} className="flex min-h-12 items-center justify-between gap-4 border-b border-border py-2 pr-2 text-sm last:border-0">
            <span>{s.label}</span>
            <Keys keys={s.keys} />
          </li>
        ))}
      </ul>
      {Object.keys(own).length > 0 && (
        <button
          type="button"
          className={`${smallBtn} mt-3 px-4 text-sm`}
          onClick={() => {
            send({ type: "cancel" });
            saveShortcuts({});
          }}
        >
          {t("resetAll")}
        </button>
      )}
    </div>
  );
}
