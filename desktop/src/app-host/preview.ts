/**
 * A project's file for the native app's Files tab (docs/product/desktop-core.md#the-inspector): what `code:preview-file`
 * read, with text as text and sizes in words, by the web app's own rules (web/src/lib/documents/preview.ts).
 */

import { imageType, pictureInProject, previewText, type PreviewAnswer } from "@/lib/documents/preview";
import { formatter, translator } from "@/lib/i18n/core";

import { invoke } from "./electron.js";
import { isOffice, officeOf, type Office } from "./office.js";

export type NativePreview =
  | { state: "unchanged" }
  /** Why it isn't shown. */
  | { state: "none"; words: string }
  /** `note`: that only its beginning is here. */
  | { state: "file"; kind: "text" | "markdown"; changed: number; note: string | null; text: string }
  | { state: "file"; kind: "pdf" | "image"; changed: number; note: null; data: Uint8Array }
  | ({ state: "file"; changed: number; note: null } & Office);

/** What the window has no reader for: it offers to open the file in its own app. */
const notDrawn = (kind: string, path: string) => kind === "image" && imageType(path) === "image/avif";

export async function previewFile(a: Record<string, unknown>): Promise<NativePreview> {
  // `picture`: one that the Markdown file at `path` names, never one on the web.
  const path = a.picture === undefined ? String(a.path ?? "") : pictureInProject(String(a.path ?? ""), String(a.picture));
  if (path === null) return { state: "none", words: translator("code")("filePreview.binary") };
  const answer = (await invoke("code:preview-file", { project: a.project, path, since: a.since })) as PreviewAnswer;
  if (answer.state === "unchanged") return answer;
  const t = translator("code");
  const size = (bytes: number) => t("filePreview.megabytes", { size: formatter().number(bytes / 1024 / 1024, { maximumFractionDigits: 1 }) });
  if (answer.state === "none")
    return { state: "none", words: answer.why === "large" ? t("filePreview.large", { size: size(answer.size), limit: size(answer.limit) }) : t("filePreview.binary") };
  const { kind, changed, data } = answer;
  if (!answer.size) return { state: "none", words: t("filePreview.empty") };
  if (notDrawn(kind, path)) return { state: "none", words: t("filePreview.binary") };
  if (isOffice(kind)) {
    const read = officeOf(kind, data);
    if (typeof read === "string") return { state: "none", words: read === "large" ? t("filePreview.unpacksLarge") : t("filePreview.unreadable") };
    return { state: "file", changed, note: null, ...read };
  }
  if (kind === "text" || kind === "markdown") return { state: "file", kind, changed, note: answer.cut ? t("filePreview.beginning", { size: size(data.length) }) : null, text: previewText(data) };
  return { state: "file", kind: kind === "pdf" ? "pdf" : "image", changed, note: null, data };
}
