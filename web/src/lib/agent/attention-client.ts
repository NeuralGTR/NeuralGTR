/**
 * Attention in a web browser (docs/product/desktop.md#attention): the page's own host announces a session that needs
 * an answer or finished, while the tab is hidden or the window isn't in front. The desktop app announces from its main
 * process instead (desktop/src/code/agent-host.ts), so this runs only for the page's host.
 */

import type { Announcement, AttentionSettings } from "./attention";

let audio: AudioContext | null = null;

/** Two short soft tones, made in the page (no sound file to load). A blocked or missing audio context stays quiet. */
function chime(kind: Announcement["kind"]) {
  try {
    audio ??= new AudioContext();
    const start = audio.currentTime;
    // A question rises, a finished turn falls.
    const notes = kind === "waiting" ? [660, 880] : [880, 660];
    notes.forEach((hz, i) => {
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      osc.frequency.value = hz;
      gain.gain.setValueAtTime(0.0001, start + i * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.12, start + i * 0.14 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + i * 0.14 + 0.13);
      osc.connect(gain).connect(audio!.destination);
      osc.start(start + i * 0.14);
      osc.stop(start + i * 0.14 + 0.14);
    });
  } catch {
    // no audio here
  }
}

/** Whether the user is looking at this page now. */
const looking = () => document.visibilityState === "visible" && document.hasFocus();

/** Notifications need a secure page (not a plain-HTTP LAN address) and the user's permission. */
export const canNotify = () => typeof window !== "undefined" && window.isSecureContext && "Notification" in window;

/** Asks for notification permission (from a click: browsers ignore it otherwise); whether it was given. */
export async function askToNotify(): Promise<boolean> {
  if (!canNotify()) return false;
  if (Notification.permission === "granted") return true;
  if (Notification.permission === "denied") return false;
  return (await Notification.requestPermission().catch(() => "denied")) === "granted";
}

export function announceInPage(a: Announcement, settings: AttentionSettings): void {
  if (looking()) return;
  if (settings.sound) chime(a.kind);
  if (settings.notify && canNotify() && Notification.permission === "granted") {
    const n = new Notification(a.title, { body: a.body, tag: `code-${a.session}`, silent: true });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  }
}
