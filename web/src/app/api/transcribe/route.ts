import { WHISPER_URL } from "@/lib/server/config";
import { gate } from "@/lib/server/accounts/http";

/** Whether the local Whisper server is running (the composer then records audio instead of using the browser's recognizer). */
export async function GET(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  try {
    const res = await fetch(`${WHISPER_URL}/`, { signal: AbortSignal.timeout(1500), cache: "no-store" });
    return Response.json({ available: res.ok });
  } catch {
    return Response.json({ available: false });
  }
}

/** Speech to text on this machine: forwards a 16 kHz WAV recording to whisper.cpp's server. */
export async function POST(request: Request) {
  const who = await gate(request);
  if (who instanceof Response) return who;
  const audio = await request.blob();
  if (!audio.size) return Response.json({ error: "No audio." }, { status: 400 });
  if (audio.size > 50 * 1024 * 1024) return Response.json({ error: "Recording is too long." }, { status: 413 });
  const form = new FormData();
  form.append("file", new File([audio], "speech.wav", { type: "audio/wav" }));
  form.append("response_format", "json");
  form.append("temperature", "0");
  try {
    const res = await fetch(`${WHISPER_URL}/inference`, { method: "POST", body: form, signal: request.signal });
    if (!res.ok) return Response.json({ error: `Whisper server returned ${res.status}` }, { status: 502 });
    const json = (await res.json()) as { text?: string };
    return Response.json({ text: (json.text ?? "").trim() });
  } catch {
    return Response.json({ error: `Whisper server unreachable at ${WHISPER_URL}` }, { status: 502 });
  }
}
