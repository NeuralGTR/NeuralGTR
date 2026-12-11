/**
 * Finding your NeuralGTR and saying plainly whether everything is connected
 * (docs/product/browser-extension.md#finding-your-neuralgtr, #checking-the-connection). Pure, tested in
 * connection.test.ts; the side panel (pages/panel.ts) gathers the facts and draws the rows.
 */

import type { ServerMode } from "./panel-machine";
import { translator } from "@/lib/i18n/core";
import { browserLocale } from "@/lib/i18n/locale";

const say = translator("extension", browserLocale());

/** At most this many servers are offered from open tabs. */
const MAX_FOUND = 3;

/**
 * NeuralGTR servers among the open tabs, the one beside the panel first: web pages titled NeuralGTR (every page of the
 * website and the app has it in its title), not the server already in use. A title is only a hint: the panel offers
 * the address, Chrome asks before the extension may reach it, and the panel checks it answers as NeuralGTR before
 * switching (`/api/auth/session`).
 */
export function foundServers(tabs: readonly { url?: string; title?: string; active?: boolean }[], current: string): string[] {
  const out: string[] = [];
  for (const t of [...tabs].sort((a, b) => Number(!!b.active) - Number(!!a.active))) {
    if (!t.url || !/\bNeuralGTR\b/.test(t.title ?? "")) continue;
    let origin: string;
    try {
      const u = new URL(t.url);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      origin = u.origin;
    } catch {
      continue;
    }
    if (origin !== current && !out.includes(origin)) out.push(origin);
    if (out.length >= MAX_FOUND) break;
  }
  return out;
}

/** Whether a reply to `/api/auth/session` came from a NeuralGTR server (its account mode is one of ours). */
export const isSessionReply = (body: unknown): boolean =>
  !!body && typeof body === "object" && ["off", "optional", "required"].includes(String((body as { mode?: unknown }).mode));

export interface Facts {
  host: string;
  paused: boolean;
  /** Chrome lets the extension reach the server. */
  access: boolean;
  /** The server answered (null: not asked, as without access). */
  reachable: boolean | null;
  /** The server's account mode and who is signed in (null: unknown). */
  account: { mode: ServerMode; email: string | null } | null;
  /** The model picked in the panel: its name and whether it calls tools. */
  model: { name: string; tools: boolean } | null;
  /** NeuralGTR tabs whose chats are connected to the extension now. */
  pages: number;
  /** The desktop app: linked to the extension, and connected now. */
  desktop: { linked: boolean; connected: boolean };
}

export type CheckAction = "resume" | "allow" | "retry" | "change-server" | "sign-in" | "open-server" | "pair";

export interface Check {
  id: string;
  /** `ok` works, `fix` needs the person (its action does it), `info` is fine as it is. */
  state: "ok" | "fix" | "info";
  title: string;
  detail?: string;
  action?: { id: CheckAction; label: string };
}

/** Each part of the connection in plain words, with the one thing to do when it doesn't work. Problems come first. */
export function connectionChecks(f: Facts): Check[] {
  const rows: Check[] = [];
  if (f.paused) rows.push({ id: "paused", state: "fix", title: say("connection.neuralgtrIsPaused"), detail: say("connection.itWonTUseYour"), action: { id: "resume", label: "Resume" } });

  if (!f.access) {
    rows.push({ id: "server", state: "fix", title: say("connection.allowAccessTo", { host: f.host }), detail: say("connection.chromeAsksOnceBeforeThe"), action: { id: "allow", label: "Allow" } });
  } else if (f.reachable === false) {
    rows.push({ id: "server", state: "fix", title: say("connection.canTReach", { host: f.host }), detail: say("connection.checkThatNeuralgtrIsRunning"), action: { id: "retry", label: say("connection.tryAgain") } });
  } else {
    rows.push({ id: "server", state: "ok", title: say("connection.connectedTo", { host: f.host }) });
  }

  if (f.access && f.reachable !== false && f.account) {
    const { mode, email } = f.account;
    if (email) rows.push({ id: "account", state: "ok", title: say("connection.signedInAs", { email }) });
    else if (mode === "off") rows.push({ id: "account", state: "ok", title: say("connection.noAccountNeeded"), detail: say("connection.thisNeuralgtrDoesnTUse") });
    else if (mode === "optional") rows.push({ id: "account", state: "info", title: say("connection.chattingAsAGuest"), detail: say("connection.signInToUseYour"), action: { id: "sign-in", label: say("connection.signIn") } });
    else rows.push({ id: "account", state: "fix", title: say("connection.notSignedIn"), detail: say("connection.thisNeuralgtrNeedsAnAccount"), action: { id: "sign-in", label: say("connection.signIn") } });
  }

  if (f.model) {
    rows.push(
      f.model.tools
        ? { id: "model", state: "ok", title: say("connection.canUseYourBrowser", { name: f.model.name }) }
        : { id: "model", state: "fix", title: say("connection.canTUseYourBrowser", { name: f.model.name }), detail: say("connection.itChatsButCanT") },
    );
  }

  if (f.access && f.reachable !== false) {
    rows.push(
      f.pages > 0
        ? { id: "pages", state: "ok", title: say("connection.chatsOnNeuralgtrCanUse"), detail: say("connection.tabsConnected", { count: f.pages }) }
        : { id: "pages", state: "info", title: say("connection.chatsOnNeuralgtrCanUse"), detail: say("connection.theyConnectWhenYouOpen", { host: f.host }), action: { id: "open-server", label: "Open" } },
    );
  }

  if (f.desktop.linked)
    rows.push(f.desktop.connected ? { id: "desktop", state: "ok", title: say("connection.linkedToTheDesktopApp") } : { id: "desktop", state: "info", title: say("connection.desktopAppLinked"), detail: say("connection.itReconnectsByItselfWhen") });
  else rows.push({ id: "desktop", state: "info", title: say("connection.desktopAppNotLinked"), detail: say("connection.signInToBothWith"), action: { id: "pair", label: "Pair" } });

  const order = { fix: 0, info: 1, ok: 2 } as const;
  return rows.map((r, i) => ({ r, i })).sort((a, b) => order[a.r.state] - order[b.r.state] || a.i - b.i).map(({ r }) => r);
}

/** The header's one-glance state: everything fine, something to look at, or not working. */
export function overall(checks: readonly Check[]): "ok" | "fix" {
  return checks.some((c) => c.state === "fix") ? "fix" : "ok";
}
