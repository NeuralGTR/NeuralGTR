/**
 * What the chat says while a reply hasn't started (docs/web.md#waiting). The first seconds show
 * only the three dots; after that a short line says what is going on, so a slow start reads as
 * "the GPU is starting" rather than "the app is slow". Our hosted GPU scales to zero after a quiet
 * spell (docs/hosting.md), and its first reply then waits for the machine to start.
 */
export interface WaitStage {
  title: string;
  detail?: string;
}

/** Below this many milliseconds the dots are enough. */
export const QUIET_MS = 2500;

export function waitStage(elapsedMs: number, provider?: string): WaitStage | null {
  if (elapsedMs < QUIET_MS) return null;
  if (provider) {
    if (elapsedMs < 20_000) return { title: `Waiting for ${provider}…` };
    return { title: `${provider} is taking a while…`, detail: "Their servers may be busy. You can stop and try again." };
  }
  if (elapsedMs < 7_000) return { title: "Connecting to the model…" };
  if (elapsedMs < 30_000) return { title: "Starting the GPU…", detail: "After a quiet spell it takes up to a minute. Replies are fast once it’s on." };
  if (elapsedMs < 75_000) return { title: "Loading the model…", detail: "Almost ready." };
  return { title: "Still starting…", detail: "This is taking longer than usual. You can stop and try again." };
}
