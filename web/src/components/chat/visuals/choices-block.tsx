"use client";

import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { ArrowUpIcon, CheckIcon } from "@/components/ui/icons";
import { answerText, parseChoices, sendChoice, type Choices } from "@/lib/visuals/choices";

/**
 * A ```choices block (lib/visuals/choices.ts, docs/product/web.md#questions): GTR's question with answers to
 * click. Live only on the last reply while nothing is being written; on older replies it stays
 * as a record of what was asked.
 */
export function ChoicesBlock({ source, streaming, interactive }: { source: string; streaming: boolean; interactive: boolean }) {
  const t = useTranslations("chat.choicesBlock");
  const parsed = useMemo(() => parseChoices(source), [source]);
  if (!parsed.ok) {
    return (
      <div className="not-prose my-4 rounded-2xl border border-border px-4 py-3 text-sm text-muted">
        {streaming ? t("writingAQuestion") : parsed.error}
      </div>
    );
  }
  return <ChoicesCard key={source} choices={parsed.value} live={interactive && !streaming} />;
}

const row =
  "flex w-full items-start gap-3 rounded-xl border border-border px-3.5 py-3 text-left text-sm transition-colors enabled:hover:bg-hover disabled:cursor-default";

function ChoicesCard({ choices, live }: { choices: Choices; live: boolean }) {
  const t = useTranslations("chat.choicesBlock");
  const [picked, setPicked] = useState<string[]>([]);
  const [otherOpen, setOtherOpen] = useState(false);
  const [other, setOther] = useState("");
  const answer = answerText(picked, otherOpen ? other : "");

  const pick = (label: string) => {
    if (!live) return;
    if (!choices.multi) return sendChoice(label);
    setPicked((p) => (p.includes(label) ? p.filter((x) => x !== label) : [...p, label]));
  };
  const submit = () => {
    if (live && answer) sendChoice(answer);
  };

  return (
    <div className="not-prose my-4 rounded-2xl border border-border p-3 sm:p-4" role="group" aria-label={choices.question || t("question")}>
      {choices.question && <p className="mb-3 px-1 text-[15px] font-medium leading-6">{choices.question}</p>}
      <div className="space-y-2">
        {choices.options.map((o, i) => {
          const on = picked.includes(o.label);
          return (
            <button
              key={o.label}
              type="button"
              disabled={!live}
              onClick={() => pick(o.label)}
              aria-pressed={choices.multi ? on : undefined}
              className={`${row} ${on ? "border-accent bg-accent/8" : ""} ${live ? "" : "opacity-70"}`}
            >
              {choices.multi ? (
                <span
                  className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border ${on ? "border-accent bg-accent text-accent-foreground" : "border-border"}`}
                >
                  {on && <CheckIcon size={13} />}
                </span>
              ) : (
                <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border border-border text-[11px] text-muted tabular-nums">
                  {i + 1}
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{o.label}</span>
                {o.description && <span className="mt-0.5 block text-muted">{o.description}</span>}
              </span>
            </button>
          );
        })}
        {choices.other && live && !otherOpen && (
          <button type="button" onClick={() => setOtherOpen(true)} className={`${row} border-dashed text-muted`}>
            <span className="mt-0.5 size-5 shrink-0" aria-hidden />
            <span>{t("somethingElse")}</span>
          </button>
        )}
        {otherOpen && live && (
          <form
            className="flex items-center gap-2 rounded-xl border border-border py-1.5 pl-3.5 pr-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <input
              autoFocus
              value={other}
              onChange={(e) => setOther(e.target.value)}
              placeholder={t("typeYourAnswer")}
              aria-label={t("yourOwnAnswer")}
              className="min-w-0 flex-1 bg-transparent py-1.5 text-base outline-none sm:text-sm"
            />
            {!choices.multi && (
              <button
                type="submit"
                disabled={!other.trim()}
                aria-label={t("sendAnswer")}
                className="grid size-9 shrink-0 place-items-center rounded-full bg-accent text-accent-foreground disabled:opacity-40"
              >
                <ArrowUpIcon size={16} />
              </button>
            )}
          </form>
        )}
      </div>
      {choices.multi && live && (
        <div className="mt-3 flex items-center justify-between gap-2 px-1">
          <span className="text-xs text-muted">{picked.length ? t("selected", { length: picked.length }) : t("pickAnyThatFit")}</span>
          <button
            type="button"
            onClick={submit}
            disabled={!answer}
            className="rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-40"
          >
            {t("send")}
          </button>
        </div>
      )}
    </div>
  );
}
