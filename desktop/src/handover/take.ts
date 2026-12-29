/** The native app's end: waits for the Electron app to open the door, and keeps all it says until the next start adds it. */

import { HandoverError, linesOf } from "./format.js";
import { enter, OPEN_MS } from "./door.js";
import { stage, type Progress } from "./staging.js";

export async function take(folder: string, data: string, stop: AbortSignal, tell: (p: Progress) => void, waitMs = OPEN_MS): Promise<void> {
  const socket = await enter(folder, stop, waitMs);
  const end = () => void socket.destroy(new HandoverError("cut"));
  stop.addEventListener("abort", end);
  try {
    // Kept open after the last line: the other app waits to hear that all of it is here.
    await stage(data, linesOf(socket.iterator({ destroyOnReturn: false })), tell, { models: true });
    await new Promise<void>((resolve) => socket.end("taken\n", () => resolve()));
  } finally {
    stop.removeEventListener("abort", end);
    socket.destroy();
  }
}
