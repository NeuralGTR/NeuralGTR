/**
 * The line a realtime call goes over (docs/product/web.md#realtime-voice; hooks/use-realtime-voice.ts drives it): WebRTC in
 * a page, here, or a WebSocket in the native app, which has no page (lib/workspace/realtime-socket.ts).
 */

import { translator } from "@/lib/i18n/core";

/** One of OpenAI's events, as far as it is read here. */
export interface CallEvent {
  type?: string;
  transcript?: string;
  error?: { message?: string; code?: string };
  response?: { id?: string; status?: string; status_details?: { error?: { message?: string; code?: string } } };
}

export interface CallTold {
  connected(): void;
  /** OpenAI's events, and `output_audio_buffer.*` for when the reply starts and stops being heard. */
  event(e: CallEvent): void;
  /** It broke off; the words for the user. */
  failed(why: string): void;
}

export interface RealtimeCall {
  /** Stops the reply. */
  interrupt(): void;
  /** How loud it is now: the reply while it speaks, else the user. */
  level(): number;
}

/**
 * Opens a call until `signal` aborts, which also ends one that is still opening. `ask` gives our server what the line
 * needs, with the user's connection and settings, and has its answer. Rejects with the words for the user.
 */
export type OpenCall = (ask: (line: { sdp: string } | { socket: true }) => Promise<string>, told: CallTold, signal: AbortSignal) => Promise<RealtimeCall>;

export const openPageCall: OpenCall = async (ask, told, signal) => {
  const tr = translator("chat");
  if (typeof RTCPeerConnection === "undefined") throw new Error(tr("voiceMode.realtime.needsWebRtc"));
  if (!navigator.mediaDevices?.getUserMedia) throw new Error(tr("voiceMode.realtime.needsHttps"));
  const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).catch(() => {
    throw new Error(tr("voiceMode.realtime.micBlocked"));
  });
  const pc = new RTCPeerConnection();
  const audio = new Audio();
  audio.autoplay = true;
  const ctx = new AudioContext();
  const channel = pc.createDataChannel("oai-events");
  const hangUp = () => {
    channel.close();
    pc.close();
    mic.getTracks().forEach((t) => t.stop());
    audio.srcObject = null;
    void ctx.close().catch(() => {});
  };
  signal.addEventListener("abort", hangUp);
  if (signal.aborted) hangUp();
  signal.throwIfAborted();
  const heard = ctx.createAnalyser();
  ctx.createMediaStreamSource(mic).connect(heard);
  let spoken: AnalyserNode | null = null;
  pc.ontrack = (e) => {
    audio.srcObject = e.streams[0];
    spoken = ctx.createAnalyser();
    ctx.createMediaStreamSource(e.streams[0]).connect(spoken);
  };
  pc.addTrack(mic.getTracks()[0], mic);
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") told.failed(tr("voiceMode.realtime.dropped"));
  };
  channel.onopen = () => told.connected();
  channel.onmessage = (m) => {
    let e: CallEvent;
    try {
      e = JSON.parse(String(m.data));
    } catch {
      return;
    }
    told.event(e);
  };
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  const answer = await ask({ sdp: offer.sdp ?? "" });
  signal.throwIfAborted();
  await pc.setRemoteDescription({ type: "answer", sdp: answer });
  const buf = new Float32Array(1024);
  return {
    interrupt() {
      if (channel.readyState !== "open") return;
      channel.send(JSON.stringify({ type: "response.cancel" }));
      channel.send(JSON.stringify({ type: "output_audio_buffer.clear" }));
    },
    level() {
      (spoken ?? heard).getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      return Math.sqrt(sum / buf.length);
    },
  };
};
