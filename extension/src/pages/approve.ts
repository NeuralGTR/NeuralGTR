/** The approval window: asks the user before NeuralGTR's first call on a site (background.ts approve). */

import type { SiteAnswer } from "../policy";
import { fillIcons } from "./icons";

const id = location.hash.slice(1);
const $ = (s: string) => document.getElementById(s)!;
fillIcons();

void (async () => {
  const d = (await chrome.runtime.sendMessage({ type: "ask-details", id })) as { site: string; client: string; what: string } | null;
  if (!d) {
    $("title").textContent = "This question has expired.";
    for (const b of ["once", "always", "deny"]) ($(b) as HTMLButtonElement).disabled = true;
    setTimeout(() => window.close(), 1500);
    return;
  }
  $("site").textContent = new URL(d.site).host;
  $("who").textContent = `${d.client} wants to:`;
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
