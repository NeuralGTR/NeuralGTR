/**
 * Hands-free voice mode helpers: an endpointer that decides when the user has finished
 * speaking (from microphone loudness), and sentence splitting so replies can be spoken
 * while the next sentence is still being synthesized.
 */

export interface EndpointerOptions {
  /** Silence after speech that ends the turn. */
  silenceMs?: number;
  /** Loud audio needed before it counts as speech (filters clicks and coughs). */
  minSpeechMs?: number;
  /** Lowest loudness (RMS, 0-1) that counts as speech, whatever the room noise. */
  minLevel?: number;
  /** A turn never runs longer than this. */
  maxMs?: number;
}

export type EndpointEvent = "speech" | "end" | null;

/**
 * Feed it one loudness reading (RMS) at a time with its timestamp; it returns "speech"
 * when speech starts and "end" when the user has gone quiet afterwards. The speech
 * threshold adapts to the room: three times the background noise level.
 */
export function createEndpointer({ silenceMs = 1200, minSpeechMs = 200, minLevel = 0.02, maxMs = 60_000 }: EndpointerOptions = {}) {
  let noise = minLevel / 3;
  let loudSince: number | null = null;
  let lastLoud = 0;
  let speaking = false;
  let start: number | null = null;
  let ended = false;
  return {
    get speaking() {
      return speaking;
    },
    push(level: number, t: number): EndpointEvent {
      if (ended) return null;
      start ??= t;
      const threshold = Math.max(minLevel, noise * 3);
      const loud = level >= threshold;
      // Track the noise floor only while nobody is talking.
      if (!loud && !speaking) noise = noise * 0.95 + level * 0.05;
      if (loud) {
        loudSince ??= t;
        lastLoud = t;
        if (!speaking && t - loudSince >= minSpeechMs) {
          speaking = true;
          return "speech";
        }
      } else {
        loudSince = null;
      }
      if (speaking && (t - lastLoud >= silenceMs || t - start >= maxMs)) {
        ended = true;
        return "end";
      }
      return null;
    },
  };
}

/** Root-mean-square loudness of a block of samples (-1..1). */
export function rms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  return samples.length ? Math.sqrt(sum / samples.length) : 0;
}

/** Text split into sentence-sized chunks for speech (short ones are joined). */
export function sentences(text: string, minChars = 40): string[] {
  const parts = text.match(/[^.!?…\n]+(?:[.!?…]+["')\]]*|\n+|$)/g) ?? [];
  const out: string[] = [];
  for (const raw of parts) {
    const s = raw.replace(/\s+/g, " ").trim();
    if (!s) continue;
    if (out.length && out[out.length - 1].length < minChars) out[out.length - 1] += ` ${s}`;
    else out.push(s);
  }
  return out;
}
