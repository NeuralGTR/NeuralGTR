import type { VoiceStatus } from "@/hooks/use-voice-mode";

/**
 * Realtime voice's lifecycle (docs/product/web.md#realtime-voice), a pure state machine (web/AGENTS.md). The driver
 * (hooks/use-realtime-voice.ts) opens the call and turns the provider's events into these.
 */
export type RealtimeState =
  | { status: "off" }
  | { status: "connecting"; attempt: number }
  | { status: "live"; attempt: number; turn: "listening" | "hearing" | "thinking" | "speaking"; heard: string }
  | { status: "failed"; error: string };

export type RealtimeEvent =
  | { type: "start"; attempt: number }
  | { type: "connected"; attempt: number }
  | { type: "speech-started"; attempt: number }
  | { type: "speech-stopped"; attempt: number }
  | { type: "heard"; attempt: number; text: string }
  | { type: "reply-started"; attempt: number }
  | { type: "reply-done"; attempt: number }
  | { type: "failed"; attempt: number; error: string }
  | { type: "end" };

const attemptOf = (s: RealtimeState) => (s.status === "connecting" || s.status === "live" ? s.attempt : null);

export function transition(s: RealtimeState, e: RealtimeEvent): RealtimeState {
  if (e.type === "end") return s.status === "off" ? s : { status: "off" };
  if (e.type === "start") return s.status === "connecting" || s.status === "live" ? s : { status: "connecting", attempt: e.attempt };
  // Anything from an earlier call (ended, or replaced by a new one) is ignored.
  if (attemptOf(s) !== e.attempt) return s;
  if (e.type === "failed") return { status: "failed", error: e.error };
  if (s.status === "connecting") return e.type === "connected" ? { status: "live", attempt: s.attempt, turn: "listening", heard: "" } : s;
  if (s.status !== "live") return s;
  switch (e.type) {
    case "speech-started":
      // Talking over the reply cuts it off on the provider's side; the user has the floor.
      return { ...s, turn: "hearing", heard: "" };
    case "speech-stopped":
      return s.turn === "hearing" ? { ...s, turn: "thinking" } : s;
    case "heard":
      return { ...s, heard: e.text };
    case "reply-started":
      return { ...s, turn: "speaking" };
    case "reply-done":
      return s.turn === "speaking" || s.turn === "thinking" ? { ...s, turn: "listening" } : s;
    default:
      return s;
  }
}

/** What the voice-mode screen shows (components/chat/voice-mode.tsx). */
export function voiceStatus(s: RealtimeState): VoiceStatus {
  if (s.status === "connecting") return "starting";
  if (s.status === "live") return s.turn;
  return "off";
}
