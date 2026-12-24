/**
 * Realtime voice in the native app (docs/product/desktop-core.md#realtime-voice): the call goes over OpenAI's WebSocket, as
 * there is no page for WebRTC. This process opens it with a secret for one call that our server had made with the user's
 * key; the window is the microphone and the loudspeaker, as in voice mode (voice-sound.ts).
 */

import { translator } from "@/lib/i18n/core";
import type { CallEvent, OpenCall } from "@/lib/voice/realtime-call";
import { SOCKET_RATE, type SocketPass } from "@/lib/voice/realtime-request";
import { createEchoGate, rms } from "@/lib/voice/voice";
import { encodeWav } from "@/lib/voice/wav";

import { listen, outputLevel, pcm16, playPiece, quiet } from "./voice-sound";

const ADDRESS = "wss://api.openai.com/v1/realtime";
/** Quieter than this is the room, or what is left of the reply. */
const VOICE = 0.01;
/** Samples of a reply that go to the window at a time: a quarter of a second. */
const PIECE = SOCKET_RATE / 4;

interface SocketEvent extends CallEvent {
  delta?: string;
  item_id?: string;
  response_id?: string;
}

/** From the window's 16000 moments a second to OpenAI's 24000, across the pieces. */
export function faster(): (samples: Float32Array) => Float32Array {
  let rest = new Float32Array(0);
  return (samples) => {
    const all = new Float32Array(rest.length + samples.length);
    all.set(rest);
    all.set(samples, rest.length);
    // Three for every two, between a sample and the next.
    const pairs = Math.max(0, (all.length - 1) >> 1);
    const out = new Float32Array(pairs * 3);
    for (let i = 0; i < pairs; i++) {
      const [a, b, c] = [all[i * 2], all[i * 2 + 1], all[i * 2 + 2]];
      out.set([a, a / 3 + (b * 2) / 3, (b * 2) / 3 + c / 3], i * 3);
    }
    rest = all.slice(pairs * 2);
    return out;
  };
}

function bytes(samples: Float32Array): string {
  const out = Buffer.alloc(samples.length * 2);
  samples.forEach((s, i) => out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, s)) * 32767), i * 2));
  return out.toString("base64");
}

export const openSocketCall: OpenCall = async (ask, told, signal) => {
  const tr = translator("chat");
  let socket: WebSocket | null = null;
  const send = (e: object) => void (socket?.readyState === 1 && socket.send(JSON.stringify(e)));

  // The user.
  const toOpenai = faster();
  const gate = createEchoGate();
  let loud = 0;
  const close = await listen((samples) => {
    const out = outputLevel();
    loud = rms(samples);
    const echo = out > 0 && gate.push(loud, out) < VOICE;
    send({ type: "input_audio_buffer.append", audio: bytes(toOpenai(echo ? new Float32Array(samples.length) : samples)) });
  });

  // The reply.
  const pieces = new Set<number>();
  let waiting: Float32Array[] = [];
  /** The one that is being made, and one whose rest is no longer wanted. */
  let making: string | null = null;
  let unwanted: string | null = null;
  let reply = { item: "", since: 0, sent: 0 };
  const silent = () => {
    if (pieces.size || making) return;
    told.event({ type: "output_audio_buffer.stopped" });
    reply = { item: "", since: 0, sent: 0 };
  };
  const flush = async () => {
    const all = waiting;
    waiting = [];
    const samples = Float32Array.from(all.flatMap((p) => [...p]));
    if (!samples.length) return;
    const wav = new Uint8Array(await encodeWav(samples, SOCKET_RATE).arrayBuffer());
    if (signal.aborted || !reply.item) return;
    if (!reply.since) {
      reply.since = performance.now();
      told.event({ type: "output_audio_buffer.started" });
    }
    reply.sent += (samples.length / SOCKET_RATE) * 1000;
    const n = playPiece(wav, (error) => {
      pieces.delete(n);
      if (error) return told.failed(error);
      silent();
    });
    pieces.add(n);
  };
  /** Stops what is heard, and tells OpenAI how far that was: the model knows only of that afterwards. */
  const cut = () => {
    unwanted = making;
    waiting = [];
    if (!reply.item) return;
    quiet(pieces);
    pieces.clear();
    const heard = reply.since ? Math.round(Math.min(reply.sent, performance.now() - reply.since)) : 0;
    send({ type: "conversation.item.truncate", item_id: reply.item, content_index: 0, audio_end_ms: heard });
    reply = { item: "", since: 0, sent: 0 };
    told.event({ type: "output_audio_buffer.cleared" });
  };

  // One after the other: a piece is made into a file on the way.
  let queue = Promise.resolve();
  const read = async (e: SocketEvent) => {
    if (signal.aborted) return;
    switch (e.type) {
      case "response.created":
        making = e.response?.id ?? "";
        return;
      case "response.output_audio.delta":
        if (!e.delta || (unwanted !== null && e.response_id === unwanted)) return;
        reply.item ||= e.item_id ?? "";
        waiting.push(pcm16(Buffer.from(e.delta, "base64")));
        if (waiting.reduce((n, p) => n + p.length, 0) >= PIECE) await flush();
        return;
      case "response.output_audio.done":
        return flush();
      case "response.done":
        await flush();
        told.event(e);
        making = null;
        // The user has the floor already.
        if (unwanted !== null && e.response?.id === unwanted) return;
        return silent();
      case "input_audio_buffer.speech_started":
        cut();
        return told.event(e);
      default:
        return told.event(e);
    }
  };

  const hangUp = () => {
    close();
    socket?.close();
    quiet(pieces);
    pieces.clear();
  };
  signal.addEventListener("abort", hangUp);
  if (signal.aborted) hangUp();
  signal.throwIfAborted();
  const pass = JSON.parse(await ask({ socket: true })) as SocketPass;
  signal.throwIfAborted();
  socket = new WebSocket(`${ADDRESS}?model=${encodeURIComponent(pass.model)}`, ["realtime", `openai-insecure-api-key.${pass.secret}`]);
  socket.onopen = () => told.connected();
  socket.onclose = () => told.failed(tr("voiceMode.realtime.dropped"));
  socket.onmessage = (m) => {
    let e: SocketEvent;
    try {
      e = JSON.parse(String(m.data));
    } catch {
      return;
    }
    queue = queue.then(() => read(e)).catch((e: unknown) => told.failed(e instanceof Error ? e.message : String(e)));
  };
  return {
    interrupt() {
      if (making) send({ type: "response.cancel" });
      cut();
    },
    level: () => Math.max(loud, outputLevel()),
  };
};
