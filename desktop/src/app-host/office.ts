/**
 * A Word, Excel or PowerPoint file for the native app's Files tab: its text, tables and pictures as plain data, read by
 * the web app's own reader (web/src/lib/documents/office-preview.ts), which keeps to limits of its own.
 */

import { excelPreview, slidesPreview, wordPreview, type Block, type Sheet } from "@/lib/documents/office-preview";
import { TooLarge } from "@/lib/documents/office-xml";

export type OfficeKind = "word" | "excel" | "powerpoint";
export const isOffice = (kind: string): kind is OfficeKind => kind === "word" || kind === "excel" || kind === "powerpoint";

export type Office =
  | { kind: "word"; blocks: Block[]; cut: boolean }
  | { kind: "excel"; sheets: Sheet[] }
  | { kind: "powerpoint"; slides: Block[][]; cut: boolean };

/** `large` when it unpacks to too much, `unreadable` when it is damaged or something else. */
export function officeOf(kind: OfficeKind, data: Uint8Array): Office | "large" | "unreadable" {
  try {
    if (kind === "word") return { kind, ...wordPreview(data) };
    if (kind === "excel") return { kind, sheets: excelPreview(data) };
    return { kind, ...slidesPreview(data) };
  } catch (e) {
    return e instanceof TooLarge ? "large" : "unreadable";
  }
}
