/**
 * The built-in browser's native questions (docs/product/code.md#the-agent-on-websites): asked by the main process, one
 * at a time, over an app window. A page, the model and a paired device can't answer or draw one. Words that come from a
 * website or a file are cleaned and cut first (`plain`), so they can't rearrange or hide the rest of the question.
 */

import { BrowserWindow, dialog, type BaseWindow } from "electron";

import { appLocale } from "../app-locale.js";
import { translator } from "../i18n.js";
import { isAppUrl } from "../policy.js";

const t = translator("desktop.browser", appLocale);

/** Someone else's words, fit for a native dialog: no control, invisible or direction characters, one line, cut. */
export const plain = (s: string, max = 120): string => {
  const one = s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
};

/** The window a question belongs to: the app's own, in front if one is; none when the app runs without a window. */
export function appWindow(): BrowserWindow | null {
  const all = BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && isAppUrl(w.webContents.getURL()));
  return all.find((w) => w.isFocused()) ?? all[0] ?? null;
}

let last: Promise<unknown> = Promise.resolve();
/** Runs `fn` once every question asked before it is answered. */
export function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const mine = last.then(fn, fn);
  last = mine.catch(() => undefined);
  return mine;
}

/**
 * Asks with buttons; the last one is the refusal, preset and what closing the question means. Returns the button's
 * index. `still` is checked when the question's turn comes: one that no longer applies counts as refused, unasked.
 */
export function askNative(o: { message: string; detail: string; buttons: string[]; still?: () => boolean }): Promise<number> {
  const no = o.buttons.length - 1;
  return inTurn(async () => {
    if (o.still && !o.still()) return no;
    const opts = { type: "question" as const, message: o.message, detail: o.detail, buttons: o.buttons, defaultId: no, cancelId: no, noLink: true };
    const win: BaseWindow | null = appWindow();
    const { response } = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts);
    return response >= 0 && response < o.buttons.length ? response : no;
  });
}

interface SignInBox {
  message: string;
  detail: string;
  name: string;
  password: string;
  give: string;
  cancel: string;
}
type Given = { name: string; password: string };

/** Whether this app can ask for a name and a password. Electron has no dialog for it, so there a website gets none. */
const signInBox = () => (dialog as { showSignInBox?: (o: SignInBox) => Promise<Given | null> }).showSignInBox;
export const canAskSignIn = (): boolean => !!signInBox();

/** Asks for the name and password that a website wants. They go back to it and nowhere else. `still` as in `askNative`, and once more after the answer. */
export function askSignIn(o: { site: string; secure: boolean; still: () => boolean }): Promise<Given | null> {
  return inTurn(async () => {
    const box = signInBox();
    if (!box || !o.still()) return null;
    const detail = o.secure ? t("signInDetail") : `${t("signInDetail")}\n\n${t("signInOpen")}`;
    const given = await box({ message: t("signInTitle", { site: plain(o.site, 200) }), detail, name: t("signInName"), password: t("signInPassword"), give: t("signIn"), cancel: t("cancel") });
    return o.still() ? given : null;
  });
}

/** What websites keep can't be stored, so sign-ins go with their tab (only the native app's web view says so). */
export const tellUnkept = (why: string): void =>
  void inTurn(() => dialog.showMessageBox({ type: "warning", message: t("unkeptTitle"), detail: t("unkeptDetail", { error: plain(why, 300) }) })).catch(() => undefined);
