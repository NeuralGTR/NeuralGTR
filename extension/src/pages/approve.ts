/** The approval window: asks the user before NeuralGTR's first call on a site (background.ts approve). */

import type { SiteAnswer } from "../policy";
import { fillText } from "./text";
import { fillIcons } from "./icons";
import { startLocale, translator } from "@/lib/i18n/core";
import { browserLocale } from "@/lib/i18n/locale";

// The browser's language, loaded before the page shows any words.
await startLocale(browserLocale());

const say = translator("extension");

const id = location.hash.slice(1);
const $ = (s: string) => document.getElementById(s)!;
fillText();
fillIcons();

void (async () => {
  const d = (await chrome.runtime.sendMessage({ type: "ask-details", id })) as { site: string; client: string; what: string } | null;
  if (!d) {
    $("title").textContent = say("approve.thisQuestionHasExpired");
    for (const b of ["once", "always", "deny"]) ($(b) as HTMLButtonElement).disabled = true;
    setTimeout(() => window.close(), 1500);
    return;
  }
  $("site").textContent = new URL(d.site).host;
  $("who").textContent = say("approve.wantsTo", { client: d.client });
  $("what").textContent = d.what;
  const send = async (answer: SiteAnswer) => {
    await chrome.runtime.sendMessage({ type: "ask-answer", id, answer });
    window.close();
  };
  $("once").addEventListener("click", () => void send("once"));
  $("always").addEventListener("click", () => void send("always"));
  $("deny").addEventListener("click", () => void send("deny"));
  document.addEventListener("keydown", (e) => e.key === "Escape" && void send("deny"));
})();
