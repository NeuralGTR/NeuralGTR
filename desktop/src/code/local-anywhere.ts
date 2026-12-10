/**
 * Local Anywhere on this computer (docs/product/local-anywhere.md#on-the-computer): whether other browsers may use its
 * local models (off until the person turns it on), whether a browser of the same account gets them without asking,
 * and keeping the computer awake while one does. The agent host serves the browsers (web/src/lib/agent/node/anywhere.ts);
 * this is the main process's part, which the page and the host can't decide.
 */

import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { app, dialog, powerSaveBlocker } from "electron";

import type { ModelsTrust } from "@/lib/pairing/pairing";

import { systemLocale, translator } from "../i18n.js";

export interface AnywhereSettings {
  on: boolean;
  /** Stay awake whenever it is on and a browser is paired, not only while a reply is written. */
  awake: boolean;
  trust: ModelsTrust;
}

const OFF: AnywhereSettings = { on: false, awake: false, trust: "ask" };
const t = translator("desktop.anywhere", () => systemLocale(app.getPreferredSystemLanguages()));
const file = () => path.join(app.getPath("userData"), "local-anywhere.json");

/** Stored or sent settings, checked: anything that isn't plainly a yes is a no. */
export function anywhereFrom(v: unknown, was: AnywhereSettings = OFF): AnywhereSettings {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const flag = (key: "on" | "awake") => (typeof o[key] === "boolean" ? o[key] : was[key]);
  return { on: flag("on"), awake: flag("awake"), trust: o.trust === "allow" || o.trust === "ask" ? o.trust : was.trust };
}

export function loadAnywhere(): AnywhereSettings {
  try {
    return anywhereFrom(JSON.parse(readFileSync(file(), "utf8")));
  } catch {
    return OFF;
  }
}

export const saveAnywhere = (s: AnywhereSettings): void => writeFileSync(file(), JSON.stringify(s), { mode: 0o600 });

/** The native question for a browser of the same account that asked for this computer's models. */
export async function approveModels(name: string, code: string): Promise<{ allow: boolean; remember: boolean }> {
  const { response, checkboxChecked } = await dialog.showMessageBox({
    type: "question",
    message: t("ask", { name }),
    detail: t("askDetail", { code }),
    buttons: [t("deny"), t("allow")],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    checkboxLabel: t("remember"),
    checkboxChecked: false,
  });
  return { allow: response === 1, remember: response === 1 && checkboxChecked };
}

export const connectedNotice = (name: string) => ({ title: t("connected"), body: t("connectedDetail", { name }) });

/** Keeps the computer from sleeping on its own while asked to (closing a laptop's lid still does). */
export function awakeKeeper(): (on: boolean) => void {
  let id: number | null = null;
  return (on) => {
    if (on === (id !== null)) return;
    if (on) id = powerSaveBlocker.start("prevent-app-suspension");
    else {
      powerSaveBlocker.stop(id!);
      id = null;
    }
  };
}
