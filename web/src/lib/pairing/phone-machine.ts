/**
 * The phone page's lifecycle (docs/product/phone.md#the-phone-page; web/AGENTS.md#lifecycles-are-state-machines):
 * check the page can do the crypto, join from a scanned link (or load the pairing kept from before), then wait for
 * the computer and stay live with it. Pure; hooks/use-phone.ts is the driver.
 */

import type { RelayState } from "./relay-client";

export type PhoneState =
  | { status: "checking" }
  /** Plain HTTP: no WebCrypto, so no pairing. */
  | { status: "insecure" }
  /** Nothing kept and no link: scan the code on the computer. */
  | { status: "unpaired"; error: string | null }
  | { status: "joining"; attempt: number }
  /**
   * Paired; waiting for the computer to answer (it may be asleep, or the app closed). `code` is set after asking
   * through the account: the computer's dialog shows it, and this page does until the computer answers.
   */
  | { status: "waiting"; attempt: number; relay: RelayState; code: string | null }
  | { status: "live"; attempt: number };

export type PhoneEvent =
  | { type: "start"; secure: boolean; link: boolean; kept: boolean }
  | { type: "joined"; attempt: number; code: string | null }
  | { type: "failed"; attempt: number; error: string }
  | { type: "relay"; attempt: number; state: RelayState }
  /** The computer answered and the client caught up. */
  | { type: "live"; attempt: number }
  | { type: "forget" };

export type PhoneEffect = { type: "join"; attempt: number } | { type: "connect"; attempt: number } | { type: "disconnect" } | { type: "clear" };

export const startPhone = (): PhoneState => ({ status: "checking" });

const attemptOf = (s: PhoneState) => ("attempt" in s ? s.attempt : 0);

export function transition(s: PhoneState, ev: PhoneEvent): { state: PhoneState; effects: PhoneEffect[] } {
  const same = { state: s, effects: [] as PhoneEffect[] };
  const next = attemptOf(s) + 1;
  switch (ev.type) {
    case "start":
      if (s.status !== "checking") return same;
      if (!ev.secure) return { state: { status: "insecure" }, effects: [] };
      if (ev.link) return { state: { status: "joining", attempt: next }, effects: [{ type: "join", attempt: next }] };
      if (ev.kept) return { state: { status: "waiting", attempt: next, relay: "connecting", code: null }, effects: [{ type: "connect", attempt: next }] };
      return { state: { status: "unpaired", error: null }, effects: [] };
    case "joined":
      if (s.status !== "joining" || s.attempt !== ev.attempt) return same;
      return { state: { status: "waiting", attempt: next, relay: "connecting", code: ev.code }, effects: [{ type: "connect", attempt: next }] };
    case "failed":
      if (attemptOf(s) !== ev.attempt || (s.status !== "joining" && s.status !== "waiting" && s.status !== "live")) return same;
      return { state: { status: "unpaired", error: ev.error }, effects: [{ type: "disconnect" }] };
    case "relay":
      if (attemptOf(s) !== ev.attempt) return same;
      if (s.status === "waiting") return s.relay === ev.state ? same : { state: { ...s, relay: ev.state }, effects: [] };
      // The stream dropped while live: back to waiting until the computer answers again.
      if (s.status === "live" && ev.state !== "online") return { state: { status: "waiting", attempt: s.attempt, relay: ev.state, code: null }, effects: [] };
      return same;
    case "live":
      if (s.status !== "waiting" || s.attempt !== ev.attempt) return same;
      return { state: { status: "live", attempt: s.attempt }, effects: [] };
    case "forget":
      if (s.status === "checking" || s.status === "insecure") return same;
      return { state: { status: "unpaired", error: null }, effects: [{ type: "disconnect" }, { type: "clear" }] };
  }
}

/** The line under the title. */
export function statusLine(s: PhoneState): string {
  switch (s.status) {
    case "checking":
      return "Starting…";
    case "insecure":
      return "This page needs a secure connection (HTTPS) to pair with your computer.";
    case "unpaired":
      return s.error ?? "Not paired with a computer yet.";
    case "joining":
      return "Pairing with your computer…";
    case "waiting":
      if (s.relay === "off") return "This server doesn't run the phone relay any more.";
      if (s.relay === "offline") return "Can't reach the relay. Trying again…";
      if (s.code) return `Allow this browser on your computer. Its NeuralGTR dialog shows the code ${s.code}.`;
      return "Waiting for your computer. Keep NeuralGTR open on it (it can run in the background).";
    case "live":
      return "Connected to your computer";
  }
}
