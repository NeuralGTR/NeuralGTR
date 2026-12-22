/**
 * What `ngtr serve` shows in its terminal (docs/product/remote.md#a-server-ngtr-serve): where it is, the folders it
 * serves, the link and code that let a browser in, and who is connected. Pure: cli/serve-command.ts draws it.
 */

import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";

const say = translator("ngtr.serveWeb", ngtrLocale);

export interface ServeScreen {
  version: string;
  url: string;
  folders: string[];
  /** The code waiting to be used, or null once it was used or ran out. */
  code: { code: string; link: string; expiresAt: number } | null;
  browsers: { name: string; seenAt: number; online: boolean }[];
  /** Programs connected with the key right now. */
  programs: number;
  /** Reached beyond this computer over plain HTTP. */
  exposed: boolean;
  /** Someone is at the terminal: keys work, and questions are asked here. */
  interactive: boolean;
}

/** Text from a project or a browser, for the terminal: no escape sequences or invisible characters. */
export const plain = (s: string) => s.replace(/[^\P{C}\n\t]/gu, "");

/** Terminal columns, counting wide (East Asian) characters as two, so the labels line up in every language. */
const width = (s: string) => [...s].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/.test(c) ? 2 : 1), 0);

export function serveScreen(s: ServeScreen, color: boolean): string {
  const sgr = (n: number) => (t: string) => (color ? `\u001b[${n}m${t}\u001b[0m` : t);
  const [bold, dim, green, yellow] = [sgr(1), sgr(2), sgr(32), sgr(33)];
  const labels = { address: say("address"), folders: say("folders"), browsers: say("browsersLabel"), code: say("code") };
  const pad = Math.max(...Object.values(labels).map(width)) + 3;
  const row = (label: string, values: string[]) => values.map((v, i) => `  ${dim(i ? " ".repeat(pad) : label + " ".repeat(pad - width(label)))}${v}`);
  const day = (at: number) => new Date(at).toLocaleDateString(ngtrLocale());
  const people = [
    ...s.browsers.map((b) => (b.online ? `${green("●")} ${plain(b.name)}  ${dim(say("now"))}` : `${dim("○")} ${plain(b.name)}  ${dim(say("lastHere", { seen: day(b.seenAt) }))}`)),
    ...(s.programs ? [`${green("●")} ${say("programs", { count: s.programs })}`] : []),
  ];
  const lines = [
    `  ${bold("NeuralGTR Code")}  ${dim(s.version)}`,
    "",
    ...row(labels.address, [s.url]),
    ...row(labels.folders, s.folders.map(plain)),
    ...row(labels.browsers, people.length ? people : [dim(say("noneYet"))]),
    "",
  ];
  if (s.exposed) lines.push(`  ${yellow(say("plainHttp"))}`, "");
  if (s.code) {
    const time = new Date(s.code.expiresAt).toLocaleTimeString(ngtrLocale(), { hour: "2-digit", minute: "2-digit" });
    lines.push(`  ${say("letIn")}`, `  ${s.code.link}`, "", ...row(labels.code, [`${bold(s.code.code)}  ${dim(say("until", { time }))}`]), "");
  } else if (s.interactive) lines.push(`  ${say("noCode")}`, "");
  lines.push(`  ${dim(s.interactive ? say("keys") : say("noTerminal"))}`);
  return `${lines.join("\n")}\n`;
}
