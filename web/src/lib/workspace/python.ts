/**
 * Python for chats without a page (docs/product/desktop-core.md#python): the native app's window runs it in a locked-down page
 * of the system's web view, and says whether it can.
 */

import type { PythonPlace, RunResult } from "@/lib/chat/python-runner";
import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";

export function windowPython(): PythonPlace {
  let able = false;
  let last = 0;
  onDesktopEvent("python:able", (d) => void (able = d === true));
  void desktopCall<boolean>("python:able").then((d) => void (able = d === true), () => {});
  return {
    ready: () => able,
    async run(code, signal) {
      const id = ++last;
      const stop = () => void desktopCall("python:stop", { id }).catch(() => {});
      if (signal?.aborted) return { ok: false, output: "Stopped." };
      signal?.addEventListener("abort", stop);
      try {
        return await desktopCall<RunResult>("python:run", { id, code });
      } catch (e) {
        return { ok: false, unavailable: true, output: e instanceof Error ? e.message : String(e) };
      } finally {
        signal?.removeEventListener("abort", stop);
      }
    },
  };
}
