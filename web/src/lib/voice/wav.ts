/** Encodes mono float samples as a 16-bit PCM WAV file (what whisper.cpp reads without ffmpeg). */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buffer);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + samples.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true); // bits per sample
  str(36, "data");
  v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

/** Decodes any recording the browser made (webm/opus, mp4) and resamples it to 16 kHz mono WAV. */
export async function toWav16k(recording: Blob): Promise<Blob> {
  const ctx = new AudioContext();
  const decoded = await ctx.decodeAudioData(await recording.arrayBuffer()).finally(() => void ctx.close());
  const rate = 16000;
  const offline = new OfflineAudioContext(1, Math.ceil(decoded.duration * rate), rate);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  return encodeWav((await offline.startRendering()).getChannelData(0), rate);
}

/** Raw samples at any rate as a 16 kHz mono WAV (voice mode's mic is already 16 kHz in most browsers). */
export async function samplesToWav16k(samples: Float32Array, rate: number): Promise<Blob> {
  if (rate === 16000) return encodeWav(samples, rate);
  const offline = new OfflineAudioContext(1, Math.ceil((samples.length / rate) * 16000), 16000);
  const buf = offline.createBuffer(1, samples.length, rate);
  buf.copyToChannel(new Float32Array(samples), 0);
  const src = offline.createBufferSource();
  src.buffer = buf;
  src.connect(offline.destination);
  src.start();
  return encodeWav((await offline.startRendering()).getChannelData(0), 16000);
}
