/** What the values in a copy must be, where the app relies on it: a field of another type is never what the app wrote. */

import type { AgentItem } from "@/lib/agent/loop";

export type Fields = Record<string, unknown>;
export type Is = (v: unknown) => boolean;
/** A check for each field of `T` that is looked at. */
export type Shape<T = Fields> = { [K in keyof T]?: Is };

export const isFields = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);
export const text: Is = (v) => typeof v === "string";
export const yesNo: Is = (v) => typeof v === "boolean";
export const number: Is = (v) => Number.isFinite(v);
/** A small whole number, as the native window reads them. */
export const counts: Is = (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 2 ** 32;
/** Milliseconds since 1970, up to the year 9999. */
export const when: Is = (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 253_402_300_800_000;
export const maybe = (is: Is): Is => (v) => v === undefined || is(v);
export const list = (is: Is): Is => (v) => Array.isArray(v) && v.every(is);
export const fields = (shape: Shape): Is => (v) => isFields(v) && Object.entries(shape).every(([name, is]) => is!(v[name]));

/** Nothing the app writes is nested deeper, and the native window reads no more than twice this. */
const DEEPEST = 64;
export const shallow = (v: unknown, left = DEEPEST): boolean => typeof v !== "object" || v === null || (left > 0 && Object.values(v).every((x) => shallow(x, left - 1)));

type Kind = AgentItem["kind"];
type Of<K extends Kind> = Extract<AgentItem, { kind: K }>;
const EDIT = fields({ path: text, before: text, after: text });
const ITEMS: { [K in Kind]: Shape<Of<K>> } = {
  user: {
    ...{ text, at: maybe(when), auto: maybe(text), command: maybe(text), steer: maybe(yesNo), queued: maybe(yesNo), from: maybe(fields({ id: text, title: text })) },
    attachments: maybe(list(fields({ id: text, name: text, size: number, kind: text, text, dataUrl: maybe(text), description: maybe(text), describedBy: maybe(text), path: maybe(text) }))),
  },
  assistant: {
    ...{ text, at: maybe(when), reasoning: maybe(text), calls: list(fields({ id: text, name: text, arguments: text })), streaming: maybe(yesNo), retry: maybe(text), retries: maybe(list(text)) },
    ...{ drafting: maybe(fields({ name: text, path: maybe(text), chars: number })), reading: maybe(fields({ done: number, total: number })) },
    ...{ usage: maybe(fields({ input: number, output: number, cached: maybe(number) })), model: maybe(text), cost: maybe(number) },
  },
  tool: {
    ...{ callId: text, name: text, args: isFields, status: text, output: text, edit: maybe(EDIT), edits: maybe(list(EDIT)), exitCode: maybe(number), image: maybe(text), artifact: maybe(isFields), app: maybe(isFields) },
    ...{ sub: maybe((v) => items(v)), subagent: maybe(fields({ id: text, agent: text, branch: maybe(text), parent: maybe(text) })), background: maybe(fields({ status: text, report: maybe(text) })) },
    ...{ outputId: maybe(text), notice: maybe(text), onceOnly: maybe(yesNo) },
  },
  plan: { plan: text, status: text },
  checkpoint: { snapshot: text, at: maybe(when), label: text },
  compaction: { at: maybe(when), status: text, text, steps: number, error: maybe(text), byApp: maybe(yesNo) },
  error: { text, limit: maybe(yesNo) },
};
/** The items of a session. One of a kind that only a later version knows is passed over by the host and the window. */
export const items: Is = list((v) => isFields(v) && text(v.id) && text(v.kind) && (!Object.hasOwn(ITEMS, v.kind as string) || fields(ITEMS[v.kind as Kind])(v)));
