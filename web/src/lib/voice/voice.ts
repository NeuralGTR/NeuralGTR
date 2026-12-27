/**
 * Hands-free voice mode helpers (docs/product/web.md#voice-mode), all pure so they are tested:
 * - an endpointer that decides when the user has finished speaking, from microphone loudness;
 * - an echo gate, so the user can talk over the reply (barge-in) without GTR's own voice
 *   coming back through the speakers and interrupting itself;
 * - a sentence stream, so the reply is spoken while it is still being written;
 * - what Whisper is told: the chat so far as its prompt, the language, and which results are
 *   not speech at all.
 */

import { currentLocale } from "@/lib/i18n/core";

/** Markdown to plain sentences, so read-aloud and voice mode does not say "asterisk" or read code. */
export function speakableText(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " (code block) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\$\$[\s\S]*?\$\$/g, " (formula) ")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_~|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export interface EndpointerOptions {
  /** Silence after speech that ends the turn. */
  silenceMs?: number;
  /** Silence after which a "pause" is reported (voice mode starts transcribing then, in case the turn is over). */
  pauseMs?: number;
  /** Loud audio needed before it counts as speech (filters clicks and coughs). */
  minSpeechMs?: number;
  /** Loud audio needed after a pause before it counts as talking again. */
  resumeMs?: number;
  /** Lowest loudness (RMS, 0-1) that counts as speech, whatever the room noise. */
  minLevel?: number;
  /** Speech is this many times louder than the room's background noise. */
  factor?: number;
  /** A turn never runs longer than this. */
  maxMs?: number;
  /** With a speech probability (Silero VAD): it starts counting as speech at this. */
  speechProb?: number;
  /** With a speech probability: once talking, speech continues down to this (hysteresis). */
  silenceProb?: number;
}

/**
 * "speech": the user started talking. "pause": they have been quiet for `pauseMs`.
 * "resume": they talk again after a pause. "end": the turn is over.
 */
export type EndpointEvent = "speech" | "pause" | "resume" | "end" | null;

/** Defaults measured against real turns (docs/product/web.md#voice-mode): short enough to feel quick, long enough for a breath. */
export const ENDPOINT_DEFAULTS = { silenceMs: 800, pauseMs: 300, minSpeechMs: 150, resumeMs: 120, minLevel: 0.015, factor: 3, maxMs: 60_000, speechProb: 0.5, silenceProb: 0.35 };

/**
 * Feed it one loudness reading (RMS) at a time with its timestamp. The speech threshold adapts
 * to the room: `factor` times the background noise, never below `minLevel`. When a speech
 * probability from the VAD model is passed too, that decides instead: it tells a voice from a
 * keyboard, a fan or a door, which loudness can't.
 */
export function createEndpointer(options: EndpointerOptions = {}) {
  const { silenceMs, pauseMs, minSpeechMs, resumeMs, minLevel, factor, maxMs, speechProb, silenceProb } = { ...ENDPOINT_DEFAULTS, ...options };
  let noise = minLevel / factor;
  let loudSince: number | null = null;
  let lastLoud = 0;
  let speaking = false;
  let speechStart = 0;
  let paused = false;
  let ended = false;
  /** When set, the turn ends at this time unless the user talks again (see `reopen`). */
  let deadline: number | null = null;
  return {
    get speaking() {
      return speaking;
    },
    get ended() {
      return ended;
    },
    /** `prob`: the VAD's speech probability for the same frame, when the model is loaded. */
    push(level: number, t: number, prob?: number): EndpointEvent {
      if (ended) return null;
      const loud = prob === undefined ? level >= Math.max(minLevel, noise * factor) : prob >= (speaking && !paused ? silenceProb : speechProb);
      // Track the noise floor only while nobody is talking.
      if (!loud && !speaking) noise = noise * 0.95 + level * 0.05;
      if (loud) {
        loudSince ??= t;
        if (!speaking) {
          if (t - loudSince >= minSpeechMs) {
            speaking = true;
            speechStart = t;
            lastLoud = t;
            return "speech";
          }
          return null;
        }
        if (paused) {
          if (t - loudSince < resumeMs) return null;
          paused = false;
          deadline = null;
          lastLoud = t;
          return "resume";
        }
        lastLoud = t;
      } else {
        loudSince = null;
      }
      if (!speaking) return null;
      const quiet = t - lastLoud;
      if ((deadline !== null ? t >= deadline : quiet >= silenceMs) || t - speechStart >= maxMs) {
        ended = true;
        return "end";
      }
      if (!paused && quiet >= pauseMs) {
        paused = true;
        return "pause";
      }
      return null;
    },
    /** Counts as already talking (the user cut into the reply). */
    startSpeech(t: number) {
      speaking = true;
      speechStart = t;
      lastLoud = t;
    },
    /**
     * Opens an ended turn again: it stays open (talking again gives "resume") until `closeAt`
     * sets when it ends. Voice mode does this while it checks what was said.
     */
    reopen() {
      ended = false;
      paused = true;
      deadline = Number.POSITIVE_INFINITY;
    },
    /** With `reopen`: the turn ends at `t` unless the user talks before then. */
    closeAt(t: number) {
      if (deadline !== null) deadline = t;
    },
  };
}

/**
 * Barge-in without self-interruption. While the reply plays, what the mic hears is partly GTR's
 * own voice coming back from the speakers (echo cancellation removes most, not all). The gate
 * learns how much of the output reaches the mic (the lower envelope of mic / output, since the
 * user is mostly quiet while listening) and passes on only what is louder than that.
 */
export function createEchoGate() {
  let coupling = 1;
  return {
    /** Mic and output loudness (RMS) of one moment; returns the loudness that isn't echo. */
    push(mic: number, out: number): number {
      if (out > 0.01) {
        const ratio = mic / out;
        // Fall fast to a lower ratio (the echo alone), rise slowly (the room or volume changed).
        coupling = ratio < coupling ? coupling * 0.7 + ratio * 0.3 : Math.min(2, coupling * 1.003);
      }
      return Math.max(0, mic - 2 * coupling * out);
    },
    get coupling() {
      return coupling;
    },
  };
}

/** Root-mean-square loudness of a block of samples (-1..1). */
export function rms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

const ABBREVIATIONS = /(?:^|\s)(?:e\.g|i\.e|etc|vs|mr|mrs|ms|dr|prof|st|no|approx|z\.b|bzw|ca)\.$/i;

/**
 * Cuts streamed markdown into speakable chunks as soon as each sentence is complete, so speech
 * can start with the first sentence of a reply. Never cuts inside a code block, after a list
 * number ("1.") or an abbreviation. Chunks shorter than `minChars` wait for the next one (better
 * prosody), except the first, which goes out as soon as it is `firstChars` long.
 */
export function createSentenceStream({ firstChars = 12, minChars = 60 } = {}) {
  let buf = "";
  let carry = "";
  let sent = 0;
  const emit = (raw: string, out: string[], final: boolean) => {
    const text = speakableText(raw);
    if (!text) return;
    carry = carry ? `${carry} ${text}` : text;
    if (final || carry.length >= (sent ? minChars : firstChars)) {
      out.push(carry);
      carry = "";
      sent++;
    }
  };
  /** Where the first complete sentence of `s` ends, or -1. */
  const cut = (s: string): number => {
    const re = /[.!?…]+["'”’)\]]*(?=\s)|\n/g;
    for (let m = re.exec(s); m; m = re.exec(s)) {
      const end = m.index + m[0].length;
      const before = s.slice(0, end);
      if ((before.match(/```/g)?.length ?? 0) % 2) continue; // inside a code block
      if (m[0] !== "\n") {
        const line = before.slice(before.lastIndexOf("\n") + 1);
        if (/^\s*\d+[.)]$/.test(line)) continue; // "1." of a numbered list
        if (ABBREVIATIONS.test(before)) continue;
        if (/\d\.$/.test(before) && /^\d/.test(s.slice(end).trimStart())) continue;
      }
      return end;
    }
    return -1;
  };
  return {
    /** Adds streamed text; returns the chunks now ready to speak. */
    push(delta: string): string[] {
      buf += delta;
      const out: string[] = [];
      for (let end = cut(buf); end > 0; end = cut(buf)) {
        emit(buf.slice(0, end), out, false);
        buf = buf.slice(end);
      }
      return out;
    },
    /** The reply is finished: whatever is left. */
    flush(): string[] {
      const out: string[] = [];
      emit(buf, out, true);
      if (carry) out.push(carry);
      buf = "";
      carry = "";
      return out;
    },
  };
}

/** Text split into sentence-sized chunks for speech (short ones are joined). */
export function sentences(text: string, minChars = 40): string[] {
  const s = createSentenceStream({ firstChars: minChars, minChars });
  return [...s.push(text), ...s.flush()];
}

/**
 * Whisper's prompt: the end of the conversation so far. Whisper reads it as the text before the
 * audio, so names, terms and the language of the chat come out right ("Kokoro", not "Fokoro").
 * About 150 tokens, under Whisper's limit of 224.
 */
export function whisperPrompt(messages: { role: string; content: string }[], maxChars = 600): string {
  const text = messages
    .filter((m) => (m.role === "user" || m.role === "assistant") && m.content.trim())
    .slice(-4)
    .map((m) => speakableText(m.content))
    .join(" ");
  if (text.length <= maxChars) return text;
  const tail = text.slice(-maxChars);
  return tail.slice(tail.indexOf(" ") + 1);
}

const CONNECTORS = new Set(
  // English, German, French, Spanish, Turkish, Dutch: words a sentence doesn't end on.
  "and but or so because then like um uh erm the a an to of with if that which also plus und aber oder weil dass denn et mais ou parce donc que y pero porque o ve ama çünkü veya ile en maar omdat of".split(" "),
);

/** Whether a transcript sounds cut off mid-thought ("… and", "so,"): voice mode then waits a little longer. */
export function looksUnfinished(text: string): boolean {
  const t = text.trim();
  if (!t || /[?!]["'”)]*$/.test(t)) return false;
  if (/(?:,|…|\.\.\.|-|:)["'”)]*$/.test(t)) return true;
  const last = t.replace(/[.,;:"'”)]+$/, "").split(/\s+/).pop()?.toLowerCase() ?? "";
  return CONNECTORS.has(last);
}

/** One segment of Whisper's verbose output. */
export interface WhisperSegment {
  text: string;
  no_speech_prob?: number;
  avg_logprob?: number;
}

/** What Whisper writes for noise or silence ("[BLANK_AUDIO]", "(music)", "♪", "."). */
export function isNonSpeech(text: string): boolean {
  const t = text.trim();
  return !t || /^[[(*♪].*[\])*♪]$/.test(t) || !/[\p{L}\p{N}]/u.test(t);
}

/** Phrases Whisper invents on near silence (from subtitle data it was trained on). */
const HALLUCINATIONS = /^(?:thank you\.?|thanks for watching!?|thank you for watching\.?|you|bye\.?|subtitles by .*|ご視聴ありがとうございました|продолжение следует\.*|untertitel .*|sous-titres .*)$/i;

/**
 * The text of the segments that are speech: drops segments Whisper itself thinks are silence
 * (OpenAI's rule: no-speech probability over 0.6 and low confidence), and the phrases it invents
 * on noise when they come with some no-speech probability.
 */
export function speechText(segments: WhisperSegment[]): string {
  return segments
    .filter((s) => {
      const noSpeech = s.no_speech_prob ?? 0;
      if (noSpeech > 0.6 && (s.avg_logprob ?? 0) < -1) return false;
      if (noSpeech > 0.2 && HALLUCINATIONS.test(s.text.trim())) return false;
      return !isNonSpeech(s.text);
    })
    .map((s) => s.text.trim())
    .join(" ")
    .trim();
}

/** Whisper's language names to ISO 639-1 codes (whisper.cpp reports names). */
const WHISPER_LANGUAGES: Record<string, string> = {
  english: "en", chinese: "zh", german: "de", spanish: "es", russian: "ru", korean: "ko", french: "fr", japanese: "ja",
  portuguese: "pt", turkish: "tr", polish: "pl", catalan: "ca", dutch: "nl", arabic: "ar", swedish: "sv", italian: "it",
  indonesian: "id", hindi: "hi", finnish: "fi", vietnamese: "vi", hebrew: "he", ukrainian: "uk", greek: "el", malay: "ms",
  czech: "cs", romanian: "ro", danish: "da", hungarian: "hu", tamil: "ta", norwegian: "no", thai: "th", urdu: "ur",
  croatian: "hr", bulgarian: "bg", lithuanian: "lt", latin: "la", maori: "mi", malayalam: "ml", welsh: "cy", slovak: "sk",
  telugu: "te", persian: "fa", latvian: "lv", bengali: "bn", serbian: "sr", azerbaijani: "az", slovenian: "sl", kannada: "kn",
  estonian: "et", macedonian: "mk", breton: "br", basque: "eu", icelandic: "is", armenian: "hy", nepali: "ne", mongolian: "mn",
  bosnian: "bs", kazakh: "kk", albanian: "sq", swahili: "sw", galician: "gl", marathi: "mr", punjabi: "pa", sinhala: "si",
  khmer: "km", shona: "sn", yoruba: "yo", somali: "so", afrikaans: "af", occitan: "oc", georgian: "ka", belarusian: "be",
  tajik: "tg", sindhi: "sd", gujarati: "gu", amharic: "am", yiddish: "yi", lao: "lo", uzbek: "uz", faroese: "fo",
  "haitian creole": "ht", pashto: "ps", turkmen: "tk", nynorsk: "nn", maltese: "mt", sanskrit: "sa", luxembourgish: "lb",
  myanmar: "my", tibetan: "bo", tagalog: "tl", malagasy: "mg", assamese: "as", tatar: "tt", hawaiian: "haw", lingala: "ln",
  hausa: "ha", bashkir: "ba", javanese: "jw", sundanese: "su", cantonese: "yue",
};

/** A language as Whisper reported it ("turkish" or "tr") as a code, or undefined. */
export function languageCode(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const n = name.trim().toLowerCase();
  if (WHISPER_LANGUAGES[n]) return WHISPER_LANGUAGES[n];
  return Object.values(WHISPER_LANGUAGES).includes(n) ? n : undefined;
}

/** The choices of Settings -> Voice -> Speech language ("auto" detects it every turn). */
export const SPEECH_LANGUAGES = ["auto", "en", "tr", "de", "fr", "es", "it", "pt", "nl", "pl", "ru", "uk", "ar", "fa", "hi", "zh", "ja", "ko", "sv", "da", "no", "fi", "el", "cs", "ro", "hu", "he", "id", "vi", "th"];

/** A speech language's name in the app's language ("tr" -> "Turkish"). */
export function languageLabel(code: string): string {
  try {
    const name = new Intl.DisplayNames([currentLocale()], { type: "language" }).of(code);
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : code;
  } catch {
    return code;
  }
}

/** Short words that are common in one and rare in the other. */
const ENGLISH = new Set("the and is are was of to that it you for with this not have be can your from they will".split(" "));
const OTHERS = new Set(
  "der die das und ist nicht ein eine mit für auf zu von sie ich wir le les des et est une dans pour que vous pas avec el los las es una por con para del se não uma os em com il lo gli che di per non sono het een van niet ve bir bu için".split(" "),
);

/** Whether a text is in English, for a voice that reads nothing else. Too few words to tell count as English. */
export function looksEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu)?.length ?? 0;
  const latin = text.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (latin < letters / 2) return false;
  let sum = 0;
  for (const w of text.toLowerCase().match(/\p{L}+/gu) ?? []) sum += ENGLISH.has(w) ? 1 : OTHERS.has(w) ? -1 : 0;
  return sum >= 0;
}
