/**
 * Reading and replacing the text of an OpenAI-style message's `content`, which is a string, a list of
 * parts (text and images), or null: an assistant message that only calls tools has `content: null`
 * (NeuralGTR Code sends those back with the tool results, lib/agent/loop.ts).
 */

export type Part = { type: string; text?: string; [key: string]: unknown };
export type Content = string | Part[] | null | undefined;

/** The text of a message (image parts dropped; "" for null). */
export const contentText = (c: Content): string =>
  typeof c === "string" ? c : (c ?? []).map((p) => (p.type === "text" ? (p.text ?? "") : "")).join("");

/** The same content with its text replaced (image parts kept). */
export const withText = (c: Content, text: string): string | Part[] =>
  Array.isArray(c) ? [...c.filter((p) => p.type !== "text"), { type: "text", text }] : text;
