/**
 * Sessions and automations as the app writes them, for reading them back from a file (node/file-store.ts) or from a copy
 * (desktop/src/handover/): a field of another type is never what the app wrote, and one such session would keep Code from
 * starting, or end the native window's connection (`app/crates/ngtr-protocol` reads them as strictly).
 */

import { checkSchedule, type Automation, type AutomationRun } from "./automations";
import type { AgentItem } from "./loop";
import type { CodeSession, RunContext } from "./protocol";

export type Fields = Record<string, unknown>;
export type Is = (v: unknown) => boolean;
/** A check for each field of `T` that is looked at. */
type Shape<T = Fields> = { [K in keyof T]?: Is };

export const isFields = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);
export const text: Is = (v) => typeof v === "string";
export const yesNo: Is = (v) => typeof v === "boolean";
/** One that couldn't be counted (NaN) is null in a file. */
const number: Is = (v) => v === null || Number.isFinite(v);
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
const items: Is = list((v) => isFields(v) && text(v.id) && text(v.kind) && (!Object.hasOwn(ITEMS, v.kind as string) || fields(ITEMS[v.kind as Kind])(v)));

const isContext = fields({
  ...{ project: fields({ id: text, root: text }), model: text, modelInfo: maybe(fields({ id: text })), describer: (v) => v === null || maybe(fields({ id: text }))(v), contextTokens: maybe(number), sandbox: maybe(yesNo) },
  ...{ platform: maybe(text), extra: maybe(isFields), media: maybe(list(text)), workspace: maybe(fields({ name: text, instructions: text, memories: list(text) })) },
} satisfies Shape<RunContext>);

const KEPT = fields({ text: (v) => v === null || text(v), compaction: (v) => v === null || text(v) });
const SESSION = fields({
  ...{ id: text, projectId: text, title: text, createdAt: when, updatedAt: when, items, todos: maybe(list(fields({ content: text, status: text }))), mode: text, workMode: maybe(text) },
  ...{ model: maybe(text), variant: maybe(text), agent: maybe(text), workProjectId: maybe(text), branch: maybe(text), lead: maybe(text), automation: maybe(text) },
  ...{ computer: maybe(yesNo), local: maybe(yesNo), mcpSkills: maybe(list(text)), cloud: maybe(fields({ repo: text, commit: text })), unread: maybe(yesNo), archived: maybe(yesNo) },
  goal: maybe(fields({ status: text, objective: text, round: counts, quiet: maybe(counts), reason: maybe(text) })),
  ...{ pluginContext: maybe(text), instructionBaseline: maybe(isFields), projectMap: maybe(KEPT), projectChecks: maybe(KEPT), claim: maybe(fields({ ctx: isContext, attempts: counts })) },
} satisfies Shape<CodeSession>);
export const isSession = (v: unknown): v is CodeSession => shallow(v) && SESSION(v);

const RUN = fields({ at: when, status: text, sessionId: maybe(text), branch: maybe(text), note: maybe(text) } satisfies Shape<AutomationRun>);
const isSchedule: Is = (v) => {
  try {
    return !!checkSchedule(v);
  } catch {
    return false;
  }
};
const AUTOMATION = fields({
  ...{ id: text, name: text, prompt: text, command: maybe(text), script: maybe(text), listening: maybe(fields({ ok: yesNo, error: maybe(text) })), ctx: isContext, mode: text },
  ...{ schedule: isSchedule, enabled: yesNo, worktree: maybe(yesNo), createdAt: when, nextAt: (v) => v === null || when(v) },
  ...{ lastRun: (v) => v === null || RUN(v), history: maybe(list(RUN)), runs: fields({ day: text, count: counts }) },
} satisfies Shape<Automation>);
export const isAutomation = (v: unknown): v is Automation => shallow(v) && AUTOMATION(v);
