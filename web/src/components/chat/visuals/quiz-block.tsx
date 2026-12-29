"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { CopyButton } from "@/components/ui/copy-button";
import { CheckIcon, CloseIcon, RefreshIcon, ShuffleIcon } from "@/components/ui/icons";
import { isCorrect, parseFlashcards, parseQuiz, type Flashcards, type Quiz } from "@/lib/visuals/quiz";

import { toolBtn, VisualFrame } from "./visual-frame";

const primary = "rounded-full bg-accent px-4 py-1.5 text-sm font-medium text-accent-foreground disabled:opacity-40";
const secondary = "rounded-full border border-border px-4 py-1.5 text-sm hover:bg-hover";

function Broken({ label, source, streaming, error }: { label: string; source: string; streaming: boolean; error: string }) {
  const t = useTranslations("chat.quizBlock");
  return (
    <VisualFrame label={label} actions={<CopyButton text={source} className={toolBtn} />}>
      <div className="px-4 py-3 text-sm text-muted">{streaming ? t("writing", { label }) : error}</div>
    </VisualFrame>
  );
}

function Progress({ at, total }: { at: number; total: number }) {
  return (
    <div className="h-1 w-full bg-surface" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={at}>
      <div className="h-full bg-accent transition-[width]" style={{ width: `${(at / total) * 100}%` }} />
    </div>
  );
}

/** A ```quiz block: one question at a time, checked on submit, with explanations and a score. */
export function QuizBlock({ source, streaming }: { source: string; streaming: boolean }) {
  const t = useTranslations("chat.quizBlock");
  const parsed = useMemo(() => parseQuiz(source), [source]);
  if (!parsed.ok) return <Broken label={t("quiz")} source={source} streaming={streaming} error={parsed.error} />;
  return <QuizRunner key={source} quiz={parsed.value} />;
}

export function QuizRunner({ quiz }: { quiz: Quiz }) {
  const t = useTranslations("chat.quizBlock");
  const format = useFormatter();
  const total = quiz.questions.length;
  const [at, setAt] = useState(0);
  const [picked, setPicked] = useState<number[]>([]);
  const [checked, setChecked] = useState(false);
  /** Per question: the picks once checked. */
  const [results, setResults] = useState<(number[] | null)[]>(() => quiz.questions.map(() => null));
  const done = at >= total;
  const correct = results.filter((r, i) => r && isCorrect(quiz.questions[i], r)).length;

  const restart = () => {
    setAt(0);
    setPicked([]);
    setChecked(false);
    setResults(quiz.questions.map(() => null));
  };

  if (done) {
    const missed = quiz.questions.map((q, i) => ({ q, i, r: results[i] ?? [] })).filter(({ q, r }) => !isCorrect(q, r));
    return (
      <VisualFrame label={t("quiz")} title={quiz.title} actions={<span className="tabular-nums">{t("questions", { total })}</span>}>
        <div className="px-5 py-5">
          <div className="text-2xl font-semibold tabular-nums">{t("scoreLine", { correct, total, pct: total ? Math.round((correct / total) * 100) : 0 })}</div>
          <div className="mt-1 text-sm text-muted">{correct === total ? t("perfectScore") : t("reviewTheYouMissed", { missed: missed.length })}</div>
          {missed.length > 0 && (
            <ol className="mt-4 space-y-3 text-sm">
              {missed.map(({ q, i, r }) => (
                <li key={i} className="rounded-xl bg-surface px-3 py-2">
                  <div className="font-medium">
                    {i + 1}. {q.question}
                  </div>
                  <div className="mt-1 text-muted">
                    {t("yourAnswer")} {r.length ? format.list(r.map((k) => q.options[k]), "unit") : t("none")} {t("correct", { join: format.list(q.answers.map((k) => q.options[k]), "unit") })}
                  </div>
                  {q.explanation && <div className="mt-1">{q.explanation}</div>}
                </li>
              ))}
            </ol>
          )}
          <button type="button" onClick={restart} className={`${secondary} mt-4 inline-flex items-center gap-1.5`}>
            <RefreshIcon size={14} /> {t("tryAgain")}
          </button>
        </div>
      </VisualFrame>
    );
  }

  const q = quiz.questions[at];
  const multi = q.answers.length > 1;
  const right = checked && isCorrect(q, picked);
  const toggle = (i: number) => {
    if (checked) return;
    setPicked((p) => (multi ? (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]) : [i]));
  };
  const check = () => {
    setChecked(true);
    setResults((r) => r.map((x, i) => (i === at ? picked : x)));
  };
  const next = () => {
    setAt((a) => a + 1);
    setPicked([]);
    setChecked(false);
  };

  return (
    <VisualFrame label={t("quiz")} title={quiz.title} actions={<span className="tabular-nums">{`${at + 1} / ${total}`}</span>}>
      <Progress at={at + (checked ? 1 : 0)} total={total} />
      <div className="px-5 py-4">
        <div className="text-[15px] font-medium leading-relaxed">{q.question}</div>
        {multi && <div className="mt-0.5 text-xs text-muted">{t("selectAllThatApply")}</div>}
        <div className="mt-3 grid gap-2" role={multi ? "group" : "radiogroup"}>
          {q.options.map((o, i) => {
            const on = picked.includes(i);
            const isAnswer = q.answers.includes(i);
            const state = !checked ? (on ? "border-accent-ink bg-accent-soft" : "border-border hover:bg-hover") : isAnswer ? "border-[#1baf7a] bg-[#1baf7a]/10" : on ? "border-danger bg-danger/10" : "border-border opacity-60";
            return (
              <button
                key={i}
                type="button"
                role={multi ? "checkbox" : "radio"}
                aria-checked={on}
                disabled={checked}
                onClick={() => toggle(i)}
                className={`flex items-start gap-3 rounded-xl border px-3 py-2 text-left text-sm transition-colors ${state}`}
              >
                <span className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border text-[11px] font-medium">
                  {checked && isAnswer ? <CheckIcon size={12} /> : checked && on ? <CloseIcon size={12} /> : String.fromCharCode(65 + i)}
                </span>
                <span>{o}</span>
              </button>
            );
          })}
        </div>
        {checked && (
          <div className="mt-3 rounded-xl bg-surface px-3 py-2 text-sm" role="status">
            <span className="font-semibold">{right ? t("correct2") : t("notQuite")}</span> {q.explanation ?? (right ? "" : t("theAnswerIs", { join: format.list(q.answers.map((k) => q.options[k]), "unit") }))}
          </div>
        )}
        <div className="mt-4 flex items-center gap-2">
          {!checked ? (
            <button type="button" onClick={check} disabled={!picked.length} className={primary}>
              {t("check")}
            </button>
          ) : (
            <button type="button" onClick={next} className={primary}>
              {at + 1 < total ? t("next") : t("seeScore")}
            </button>
          )}
          <span className="ml-auto text-xs text-muted tabular-nums">{t("correctSoFar", { correct })}</span>
        </div>
      </div>
    </VisualFrame>
  );
}

/** A ```flashcards block: flip a card, mark it known or not, go through the deck again. */
export function FlashcardsBlock({ source, streaming }: { source: string; streaming: boolean }) {
  const t = useTranslations("chat.quizBlock");
  const parsed = useMemo(() => parseFlashcards(source), [source]);
  if (!parsed.ok) return <Broken label={t("flashcards")} source={source} streaming={streaming} error={parsed.error} />;
  return <FlashcardsRunner key={source} set={parsed.value} />;
}

/** A placeholder while a quiz or deck is still being written (its answers stay hidden). */
export function Writing({ label }: { label: string }) {
  const t = useTranslations("chat.quizBlock");
  return (
    <VisualFrame label={label} actions={null}>
      <div className="px-4 py-3 text-sm text-muted">{t("writing2")} {label}…</div>
    </VisualFrame>
  );
}

export function FlashcardsRunner({ set }: { set: Flashcards }) {
  const t = useTranslations("chat.quizBlock");
  const [order, setOrder] = useState<number[] | null>(null);
  const [at, setAt] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [known, setKnown] = useState<Set<number>>(new Set());
  const { cards, title } = set;
  const deck = order ?? cards.map((_, i) => i);
  const done = at >= deck.length;
  const card = cards[deck[Math.min(at, deck.length - 1)]];

  const go = (d: number) => {
    setAt((a) => Math.max(0, Math.min(deck.length, a + d)));
    setFlipped(false);
  };
  const mark = (ok: boolean) => {
    setKnown((k) => {
      const n = new Set(k);
      if (ok) n.add(deck[at]);
      else n.delete(deck[at]);
      return n;
    });
    go(1);
  };
  const restart = (onlyMissed: boolean) => {
    const missed = cards.map((_, i) => i).filter((i) => !known.has(i));
    setOrder(onlyMissed && missed.length ? missed : null);
    if (!onlyMissed) setKnown(new Set());
    setAt(0);
    setFlipped(false);
  };
  const shuffle = () => {
    const d = [...deck];
    for (let i = d.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [d[i], d[j]] = [d[j], d[i]];
    }
    setOrder(d);
    setAt(0);
    setFlipped(false);
  };

  return (
    <VisualFrame
      label={t("flashcards")}
      title={title}
      actions={
        <>
          <span className="tabular-nums">{`${Math.min(at + 1, deck.length)} / ${deck.length}`}</span>
          <button type="button" onClick={shuffle} className={toolBtn} title={t("shuffle")} aria-label={t("shuffle")}>
            <ShuffleIcon size={14} />
          </button>
        </>
      }
    >
      <Progress at={at} total={deck.length} />
      {done ? (
        <div className="px-5 py-5">
          <div className="text-2xl font-semibold tabular-nums">
            {t("ofKnown", { size: known.size, length: cards.length })}
          </div>
          <div className="mt-4 flex gap-2">
            {known.size < cards.length && (
              <button type="button" onClick={() => restart(true)} className={primary}>
                {t("reviewThe")} {cards.length - known.size} {t("left")}
              </button>
            )}
            <button type="button" onClick={() => restart(false)} className={secondary}>
              {t("startOver")}
            </button>
          </div>
        </div>
      ) : (
        <div className="px-5 py-4">
          <button
            type="button"
            onClick={() => setFlipped((f) => !f)}
            aria-label={flipped ? t("showFront") : t("showAnswer")}
            className="flex min-h-40 w-full flex-col items-center justify-center rounded-2xl border border-border bg-surface px-6 py-6 text-center hover:bg-hover"
          >
            <span className="label mb-2">{flipped ? t("answer") : t("card")}</span>
            <span className={flipped ? "text-[15px] leading-relaxed" : "text-lg font-semibold"}>{flipped ? card.back : card.front}</span>
            {!flipped && <span className="mt-3 text-xs text-muted">{t("clickToFlip")}</span>}
          </button>
          <div className="mt-4 flex items-center gap-2">
            <button type="button" onClick={() => go(-1)} disabled={at === 0} className={`${secondary} disabled:opacity-40`}>
              {t("back")}
            </button>
            {flipped ? (
              <>
                <button type="button" onClick={() => mark(false)} className={`${secondary} ml-auto`}>
                  {t("stillLearning")}
                </button>
                <button type="button" onClick={() => mark(true)} className={primary}>
                  {t("gotIt")}
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setFlipped(true)} className={`${primary} ml-auto`}>
                {t("showAnswer")}
              </button>
            )}
          </div>
        </div>
      )}
    </VisualFrame>
  );
}
