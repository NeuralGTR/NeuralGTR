"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";

import { CloseIcon, MicIcon, PlusIcon, SpeakerIcon, StopIcon, UploadIcon } from "@/components/ui/icons";
import { desktopCall } from "@/lib/desktop/desktop-bridge";
import type { Decision, SpecialistJob } from "@/lib/models/local-jobs";
import type { LocalModel, LocalStatus } from "@/lib/models/local-models";
import { encodeWav, toSamples16k } from "@/lib/voice/wav";

const field = "w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none focus:border-foreground/40";
const primary = "inline-flex min-h-10 items-center gap-2 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground transition-opacity hover:opacity-85 disabled:opacity-40";
const quiet = "inline-flex min-h-10 items-center gap-2 rounded-full border border-border px-4 text-sm transition-colors hover:bg-hover disabled:opacity-40";
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface TryProps {
  model: LocalModel;
  settings: LocalStatus["settings"];
}

/** Runs one request at a time, with what went wrong. */
function useAsk() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ask = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, ask, setError };
}

/** Whether NeuralGTR itself uses this model for its voice features. */
function UseForVoice({ checked, label, hint, onChange }: { checked: boolean; label: string; hint: string; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 accent-current" />
      <span className="flex min-w-0 flex-col">
        {label}
        <span className="text-xs leading-4 text-muted">{hint}</span>
      </span>
    </label>
  );
}

function TrySpeak({ model, settings }: TryProps) {
  const t = useTranslations("localModels.try");
  const { busy, error, ask, setError } = useAsk();
  const [text, setText] = useState(() => t("speakSample"));
  const mine = settings.speakWith === model.id;
  const [voices, setVoices] = useState<string[]>([]);
  const [voice, setVoice] = useState(mine ? (settings.speakVoice ?? "") : "");
  const [sound, setSound] = useState<string | null>(null);
  useEffect(() => () => void (sound && URL.revokeObjectURL(sound)), [sound]);

  const set = (change: Partial<LocalStatus["settings"]>) => void desktopCall("local-models:settings", change).catch((e) => setError(message(e)));
  const speak = () =>
    void ask(async () => {
      const wav = await desktopCall<Uint8Array>("local-models:speak", { id: model.id, text, voice: voice || undefined });
      setSound(URL.createObjectURL(new Blob([new Uint8Array(wav)], { type: "audio/wav" })));
      // The voices are the engine's to name, once it runs.
      setVoices(await desktopCall<string[]>("local-models:voices", { id: model.id }));
    });

  return (
    <>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={5000} aria-label={t("speakText")} className={field} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy || !text.trim()} onClick={speak} className={primary}>
          <SpeakerIcon size={15} /> {busy ? t("speaking") : t("speak")}
        </button>
        {(voices.length > 1 || voice) && (
          <select
            value={voice}
            onChange={(e) => {
              setVoice(e.target.value);
              if (mine) set({ speakVoice: e.target.value || null });
            }}
            aria-label={t("voice")}
            className="min-h-10 max-w-full rounded-full border border-border bg-background px-3 text-sm"
          >
            <option value="">{t("voiceDefault")}</option>
            {[...new Set([...voices, ...(voice ? [voice] : [])])].map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        )}
      </div>
      {sound && <audio key={sound} src={sound} controls autoPlay className="w-full" />}
      {error && <p className="text-sm text-danger">{error}</p>}
      <UseForVoice
        checked={mine}
        label={t("speakUse")}
        hint={t("speakUseHint")}
        onChange={(on) =>
          void desktopCall("local-models:settings", { speakWith: on ? model.id : null })
            .then(() => (on && voice ? desktopCall("local-models:settings", { speakVoice: voice }) : undefined))
            .catch((e) => setError(message(e)))
        }
      />
    </>
  );
}

function TryListen({ model, settings }: TryProps) {
  const t = useTranslations("localModels.try");
  const { busy, error, ask, setError } = useAsk();
  const [heard, setHeard] = useState<string | null>(null);
  const [recorder, setRecorder] = useState<MediaRecorder | null>(null);
  const file = useRef<HTMLInputElement>(null);
  // The microphone is let go when the panel closes mid-recording.
  useEffect(() => () => recorder?.stream.getTracks().forEach((x) => x.stop()), [recorder]);

  const transcribe = (recording: Blob) =>
    void ask(async () => {
      const wav = encodeWav(
        await toSamples16k(recording).catch(() => {
          throw new Error(t("listenUnreadable"));
        }),
        16000,
      );
      setHeard(await desktopCall<string>("local-models:transcribe", { id: model.id, audio: new Uint8Array(await wav.arrayBuffer()) }));
    });

  const record = async () => {
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
    } catch {
      return setError(t("micBlocked"));
    }
    const r = new MediaRecorder(stream);
    const parts: Blob[] = [];
    r.ondataavailable = (e) => parts.push(e.data);
    r.onstop = () => {
      stream.getTracks().forEach((x) => x.stop());
      setRecorder(null);
      if (parts.length) transcribe(new Blob(parts, { type: r.mimeType }));
    };
    r.start();
    setRecorder(r);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => (recorder ? recorder.stop() : void record())} className={primary}>
          {recorder ? <StopIcon size={15} /> : <MicIcon size={15} />} {recorder ? t("listenStop") : busy ? t("listening") : t("listen")}
        </button>
        <button type="button" disabled={busy || !!recorder} onClick={() => file.current?.click()} className={quiet}>
          <UploadIcon size={15} /> {t("listenFile")}
        </button>
        <input
          ref={file}
          type="file"
          accept="audio/*,video/mp4,video/webm"
          hidden
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = "";
            if (picked) transcribe(picked);
          }}
        />
      </div>
      {heard !== null && (
        <p aria-live="polite" className="rounded-xl bg-surface px-3 py-2 text-sm leading-6 break-words whitespace-pre-wrap select-text">
          {heard || t("listenNothing")}
        </p>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}
      <UseForVoice
        checked={settings.listenWith === model.id}
        label={t("listenUse")}
        hint={t("listenUseHint")}
        onChange={(on) => void desktopCall("local-models:settings", { listenWith: on ? model.id : null }).catch((e) => setError(message(e)))}
      />
    </>
  );
}

type Kind = Decision["type"];
interface Question {
  key: number;
  type: Kind;
  ask: string;
  options: string;
}
const KINDS: readonly Kind[] = ["noul", "choice", "score"];
const optionsOf = (q: Question) => q.options.split("\n").map((o) => o.trim()).filter(Boolean);
const ready = (q: Question) => !!q.ask.trim() && (q.type === "noul" || new Set(optionsOf(q)).size > 1);

/** One probability as a bar; the likeliest answer stands out. */
function Bar({ label, value, top }: { label: string; value: number; top: boolean }) {
  const t = useTranslations("localModels.try");
  return (
    <li className="flex items-center gap-3 text-xs">
      <span className={`w-28 shrink-0 truncate sm:w-40 ${top ? "font-medium" : "text-muted"}`} title={label}>
        {label}
      </span>
      <span className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-hover">
        <span className={`block h-full rounded-full ${top ? "bg-accent" : "bg-foreground/25"}`} style={{ width: `${Math.max(1, value * 100)}%` }} />
      </span>
      <span className="w-12 shrink-0 text-right tabular-nums">{t("share", { share: value })}</span>
    </li>
  );
}

function Answer({ ask, answer }: { ask: string; answer: Decision }) {
  const t = useTranslations("localModels.try");
  const bars: [string, number][] =
    answer.type === "noul"
      ? [
          [t("yes"), answer.noul],
          [t("no"), 1 - answer.noul],
        ]
      : Object.entries(answer.probabilities).map(([k, p]) => [answer.type === "score" ? (answer.legend[k] ?? k) : k, p]);
  const best = Math.max(...bars.map(([, p]) => p));
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-surface px-3 py-3">
      <p className="text-sm font-medium break-words">{ask}</p>
      <ul className="flex flex-col gap-1.5">
        {bars.map(([label, p]) => (
          <Bar key={label} label={label} value={p} top={p === best} />
        ))}
      </ul>
      {answer.type === "score" && <p className="text-xs text-muted">{t("score", { score: answer.score, max: bars.length - 1 })}</p>}
    </div>
  );
}

function TryDecide({ model }: TryProps) {
  const t = useTranslations("localModels.try");
  const { busy, error, ask } = useAsk();
  const [state, setState] = useState(() => t("decideSample"));
  const [questions, setQuestions] = useState<Question[]>(() => [
    { key: 1, type: "noul", ask: t("decideAskYes"), options: "" },
    { key: 2, type: "choice", ask: t("decideAskChoice"), options: t("decideOptions") },
  ]);
  const [answers, setAnswers] = useState<{ ask: string; answer: Decision }[]>([]);
  const change = (key: number, over: Partial<Question>) => setQuestions((qs) => qs.map((q) => (q.key === key ? { ...q, ...over } : q)));
  const id = useId();

  const send = () =>
    void ask(async () => {
      const got = await desktopCall<Decision[]>("local-models:decide", { id: model.id, state, questions: questions.map((q) => ({ type: q.type, ask: q.ask, options: optionsOf(q) })) });
      setAnswers(got.map((answer, i) => ({ ask: questions[i].ask, answer })));
    });

  return (
    <>
      <label htmlFor={`${id}-text`} className="text-xs font-medium text-muted">
        {t("decideText")}
      </label>
      <textarea id={`${id}-text`} value={state} onChange={(e) => setState(e.target.value)} rows={3} maxLength={50_000} className={field} />
      <ul className="flex flex-col gap-3">
        {questions.map((q, i) => (
          <li key={q.key} className="flex flex-col gap-2 rounded-xl border border-border p-3">
            <div className="flex items-center gap-2">
              <select
                value={q.type}
                onChange={(e) => change(q.key, { type: e.target.value as Kind })}
                aria-label={t("decideKind")}
                className="min-h-9 min-w-0 rounded-full border border-border bg-background px-3 text-sm"
              >
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t("kind", { kind: k })}
                  </option>
                ))}
              </select>
              <span className="flex-1" />
              {questions.length > 1 && (
                <button
                  type="button"
                  onClick={() => setQuestions((qs) => qs.filter((x) => x.key !== q.key))}
                  aria-label={t("decideRemove", { number: i + 1 })}
                  title={t("decideRemove", { number: i + 1 })}
                  className="flex size-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground"
                >
                  <CloseIcon size={14} />
                </button>
              )}
            </div>
            <input value={q.ask} onChange={(e) => change(q.key, { ask: e.target.value })} placeholder={t("decideAsk")} aria-label={t("decideAsk")} maxLength={2000} className={field} />
            {q.type !== "noul" && (
              <textarea
                value={q.options}
                onChange={(e) => change(q.key, { options: e.target.value })}
                rows={3}
                placeholder={t("decideOptionsHint", { kind: q.type })}
                aria-label={t("decideOptionsHint", { kind: q.type })}
                className={field}
              />
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy || !state.trim() || !questions.every(ready)} onClick={send} className={primary}>
          {busy ? t("deciding") : t("decide")}
        </button>
        <button type="button" disabled={questions.length >= 20} onClick={() => setQuestions((qs) => [...qs, { key: Math.max(...qs.map((q) => q.key)) + 1, type: "noul", ask: "", options: "" }])} className={quiet}>
          <PlusIcon size={14} /> {t("decideAdd")}
        </button>
      </div>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div aria-live="polite" className="flex flex-col gap-2">
        {answers.map((a, i) => (
          <Answer key={i} ask={a.ask} answer={a.answer} />
        ))}
      </div>
    </>
  );
}

/**
 * **Try it** under a model that speaks, transcribes or decides, in Settings → Models → On this computer
 * (docs/product/local-models.md#speech-transcription-and-decisions): the model at work, and the switch that lets
 * NeuralGTR's own voice features use it.
 */
export function LocalModelTry({ job, ...props }: TryProps & { job: Exclude<SpecialistJob, "embed"> }) {
  return <div className="flex w-full flex-col gap-3 border-t border-border pt-3">{job === "speak" ? <TrySpeak {...props} /> : job === "listen" ? <TryListen {...props} /> : <TryDecide {...props} />}</div>;
}
