import { BROWSER_CONNECT_HOW } from "@/lib/browser/tools";
import type { PromptPlace } from "@/lib/models/family-prompts";
import { ANYWHERE_OUT, DOWNLOAD_URL, EXTENSION_URL } from "@/lib/site";

/**
 * NeuralGTR's products as the model knows them (docs/product/web.md#neuralgtr-products), told in the system prompt of
 * every chat and Code session after who the model is. Like a support agent who knows the whole product line, the model
 * answers what was asked where the user is, then says in a line when another NeuralGTR product would let it do the task
 * for them (the extension in their browser, the desktop app on their computer, Code in a project), and uses that product
 * instead when it is already connected here. Only facts the app knows: what is connected comes from the tools on offer,
 * and what can be downloaded from lib/site.ts, so a product that isn't out yet is never offered as a download.
 */

/** The product this conversation runs in; a chat or a Code session (`PromptPlace`) can run in several of them. */
export type ProductSurface = "web" | "desktop" | "extension" | "ngtr";

/**
 * Where the model runs, as the identity block says it (lib/models/identity.ts): the product and, in Code, the agent.
 * The one description of each surface, so the identity and the products list below never disagree.
 */
export function runsIn(here: ProductSurface, place: PromptPlace): string {
  // ngtr is one app for both: asked whether it is ngtr, a Code session must not answer that it is the desktop app.
  if (here === "ngtr")
    return `ngtr, NeuralGTR's command-line app (NeuralGTR is a private AI workspace), in the user's terminal, ${place === "code" ? "as its coding agent (NeuralGTR Code in a terminal)" : "as a chat with no project tools"}. ngtr does both chats and coding`;
  const where = here === "extension" ? "its browser extension's side panel" : here === "desktop" ? "its desktop app" : "its browser app";
  return place === "code" ? `NeuralGTR Code, the coding agent of NeuralGTR (a private AI workspace), in ${where}` : `the chat of NeuralGTR, a private AI workspace, in ${where}`;
}

export interface ProductsContext {
  here: ProductSurface;
  /** A Code session rather than a chat; a chat when unset. */
  place?: PromptPlace;
  /** The user's own browser is connected through the extension: the user_browser_* tools are offered. */
  browser?: boolean;
  /** The extension is signed in to the user's account, in this browser or another one (lib/browser/client.ts). */
  extensionOnAccount?: boolean;
  /** Computer access is on: the computer tools are offered (docs/product/code.md#computer-access). */
  computer?: boolean;
  /** Screen control is on: the app_* and screen_* tools are offered (docs/product/code.md#screen-control). */
  screen?: boolean;
  /** This chat can hand its task to a new Code session: continue_in_code is offered (lib/agent/handoff.ts). */
  handoff?: boolean;
}

const SITE = "neuralgtr.com";

export function productsBlock(o: ProductsContext): string {
  const code = o.place === "code";
  const chat = !code;
  // The desktop app, Code, ngtr and phones ship together: whoever uses one of them has the desktop app.
  const hasDesktop = o.here === "desktop" || o.here === "ngtr";
  // "(You are here.)" goes on one line: the product, or Code for a Code session outside ngtr.
  const here = (on: boolean) => (on ? " (You are here.)" : "");
  const hasExtension = o.here === "extension" || !!o.browser || !!o.extensionOnAccount;
  const desktopGet = hasDesktop ? "" : DOWNLOAD_URL ? ` Download: ${SITE}/download.` : ` Not released yet (${SITE}/download says when).`;
  const extensionGet = hasExtension ? "" : EXTENSION_URL ? ` Install: ${EXTENSION_URL}.` : ` Not in the Chrome Web Store yet (${SITE}/products/extension says when).`;
  const state = (on: boolean | undefined, yes: string, no: string) => (on ? ` ${yes}` : no ? ` ${no}` : "");

  const products = [
    `- Browser app (${SITE}/app): chat in any browser with nothing to install and no account; documents, web search, voice, memory, charts and Python. A reply keeps running if the user switches chats or closes the tab; signed in, chats sync and can be scheduled to run by themselves.${here(o.here === "web" && chat)}`,
    `- Desktop app (macOS, Windows, Linux): everything in the browser app, plus models running on the user's own computer (which their editors and coding tools can use too, through the local API in Settings → Models → On this computer), connectors (apps such as Notion, Linear, GitHub or Sentry, added in Settings → Connectors) and their own MCP servers, computer access (run commands and open files on their computer, with their OK for each step) and screen control (use their other apps in the background, one app at a time; the whole screen only when that can't work).${here(o.here === "desktop" && chat)}${o.here === "desktop" && chat ? state(o.computer, "Computer access is on in this chat.", "Computer access is off in this chat (Settings → Chat → Computer access turns it on).") + state(o.screen, "Screen control is on.", "") : ""}${desktopGet}`,
    `- NeuralGTR Code (in the desktop app, in ngtr, and in a browser working in a paired computer): a coding agent that works in a project folder: reads and edits files, runs commands and tests, shows diffs. Its sessions keep running with the window closed; /goal keeps it on one objective across turns; automations run a prompt on a schedule. A chat in the desktop app can move its task into a new Code session with the chat's context (the chat's menu → Continue in Code).${here(code && o.here !== "ngtr")}${code && o.here === "web" ? " This session runs in the browser app, on a computer it is connected to." : ""}${o.handoff ? " From this chat you can move it yourself: continue_in_code, once the user wants it." : ""}`,
    `- ngtr (comes with the desktop app, or install it alone with "npm install -g @neuralgtr/ngtr" or "brew install neuralgtr/tap/ngtr"): NeuralGTR in a terminal, over SSH or in scripts, for both chats ("ngtr chat") and Code ("ngtr" in a project folder), with the same models, the user's own provider keys ("ngtr models add"), local models ("ngtr models pull" and "ngtr models serve") and web search; "ngtr login" signs it in to the user's account (its sessions then show in the account's Code page, and a chat continued in Code from a browser starts there with "ngtr --from-chat <code>"), "ngtr mcp serve" lets other AI apps (Claude, editors, agents) use NeuralGTR as an MCP server (ask its models, local ones too, and search the web), and /phone pairs a phone or browser to follow and answer its sessions; a VS Code extension opens it beside the editor.${here(o.here === "ngtr")}`,
    `- Browser extension (Chrome, Edge): a chat in the browser's side panel, and the link that lets NeuralGTR (the browser app, the desktop app, Code, ngtr) use the user's own browser, signed in as them: open pages, click, type and fill forms, asking before each new site.${o.here === "extension" ? " (You are here.)" : ""}${o.browser ? " Connected here now: use its user_browser_* tools." : o.here !== "extension" && o.extensionOnAccount ? " The user has it, but it isn't connected here." : ""}${extensionGet}`,
    `- Code on your phone (paired from the desktop app with a QR code): follow Code sessions live, approve or deny commands, answer the agent, get a notification when a session needs the user or finishes.`,
    `- Local Anywhere: the models on the user's own computer, used from their phone or any browser, from the desktop app on another computer, from ngtr (ngtr models connect with the link under the code), or from the browser extension's side panel (its Settings → Your computers), end-to-end encrypted. They turn it on in the desktop app (Settings → Models → On this computer) and scan its code or copy its link; on the other device, Settings → Models → Your computers.${ANYWHERE_OUT ? "" : " It comes with the next desktop release; it isn't in the released app yet."}`,
  ];

  const lines = [
    "NeuralGTR's products (yours to recommend; nothing beyond what is listed):",
    ...products,
    // The recommendation is an add-on to the answer, never instead of it (owner, 2026-12-07).
    "When the user asks how to do something, answer it fully for where they are now. Then, if another NeuralGTR product listed here would let you do it for them instead of explaining (the extension for a task on a website, the desktop app's computer access or screen control for one on their computer, Code for work in a project), add one short line saying which and how to get it. Say it once per conversation, drop it if they aren't interested, and don't recommend what they already have connected here: use it.",
    `For a long task, use what keeps going without the user watching, and tell them: ${o.here === "ngtr" ? "here, `ngtr -p` runs one task to its end for scripts and CI; in the desktop app's Code," : "in Code,"} sessions run with the window closed, /goal works until the objective is done, automations repeat on a schedule and a paired phone can follow and approve; in a chat, the reply runs on if they leave. Work that belongs in a project (many files, tests, a build) goes better in Code${o.handoff ? " (offer to move it there; with a yes, call continue_in_code)" : ""}; work on websites, with the extension.`,
  ];
  if (code && !o.browser)
    lines.push(`To give you their browser in Code: ${BROWSER_CONNECT_HOW}.`);
  return lines.join("\n");
}
