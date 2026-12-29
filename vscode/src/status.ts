/**
 * Where the local models stand, in words (docs/product/vscode.md#setting-it-up): the status bar's text, the sentence
 * that says what it means and what to do, and which steps the menu offers. models.ts finds the state out and shows it.
 */
import { translator } from "@/lib/i18n/core";

const say = translator("vscode");

export type State =
  /** No key yet. */
  | { is: "setup" }
  | { is: "checking" }
  | { is: "on"; count: number }
  | { is: "down"; origin: string }
  /** The API refused the key. */
  | { is: "key" }
  /** The address in the settings isn't one on this computer. */
  | { is: "address" }
  | { is: "other"; origin: string; detail: string };

export type Step = "chat" | "key" | "check" | "address" | "guide";

export interface Status {
  /** The status bar's text, with VS Code's icon. */
  text: string;
  detail: string;
  /** How it is coloured there: something to fix, or something wrong. */
  tone: "plain" | "warning" | "error";
  /** The menu's steps, the one that helps most first. */
  steps: Step[];
}

export function statusOf(s: State): Status {
  switch (s.is) {
    case "setup":
      return { text: `$(plug) ${say("statusSetup")}`, detail: say("statusSetupDetail"), tone: "plain", steps: ["key", "guide", "address"] };
    case "checking":
      return { text: `$(sync~spin) ${say("statusChecking")}`, detail: say("statusChecking"), tone: "plain", steps: ["key", "guide", "address"] };
    case "on":
      return s.count
        ? { text: `$(check) ${say("statusOn", { count: s.count })}`, detail: say("statusOnDetail", { count: s.count }), tone: "plain", steps: ["chat", "check", "key", "address", "guide"] }
        : { text: `$(info) ${say("statusOn", { count: 0 })}`, detail: say("statusNoModels"), tone: "warning", steps: ["check", "key", "address", "guide"] };
    case "down":
      return { text: `$(debug-disconnect) ${say("statusDown")}`, detail: say("apiDown", { origin: s.origin }), tone: "warning", steps: ["check", "guide", "address", "key"] };
    case "key":
      return { text: `$(key) ${say("statusKey")}`, detail: say("statusKeyDetail"), tone: "error", steps: ["key", "check", "guide", "address"] };
    case "address":
      return { text: `$(warning) ${say("statusAddress")}`, detail: say("badAddress"), tone: "error", steps: ["address", "guide"] };
    case "other":
      return { text: `$(warning) ${say("statusOther")}`, detail: say("apiFailed", { origin: s.origin, detail: s.detail }), tone: "warning", steps: ["check", "address", "key", "guide"] };
  }
}
