/**
 * Sessions and automations as the app writes them, for reading them back from a file (node/file-store.ts) or from a copy
 * (desktop/src/handover/). One with a part of another type would keep Code from starting, or end the native window's connection
 * (`app/crates/ngtr-protocol`). So what nothing depends on is left out or set anew, a cost or a title, and only a session whose
 * words, steps or place can't be read isn't read at all. Nor is one whose limits can't be read, such as whether it stays on this
 * computer: left out, they would allow more.
 */

import { checkSchedule, type Automation, type AutomationRun } from "./automations";
import type { AgentItem } from "./loop";
import type { CodeSession, RunContext } from "./protocol";

export type Fields = Record<string, unknown>;
/** Where in a session or automation something is, by the names of its fields only. */
type Say = (at: string) => void;
const BAD = Symbol("can't be read");
/** Whether a value is right, and how one is read that is wrong in part: what is right in it, or `BAD`. */
export interface Is {
  (v: unknown): boolean;
  read?: (v: unknown, at: string, say: Say) => unknown;
}
const read = (is: Is, v: unknown, at: string, say: Say): unknown => {
  if (is.read) return is.read(v, at, say);
  if (is(v)) return v;
  say(at);
  return BAD;
};
const reads = (is: (v: unknown) => boolean, how: NonNullable<Is["read"]>): Is => Object.assign((v: unknown) => is(v), { read: how });
/** A check for each field of `T` that is looked at. */
type Shape<T = Fields> = { [K in keyof T]?: Is };

export const isFields = (v: unknown): v is Fields => !!v && typeof v === "object" && !Array.isArray(v);
export const text: Is = (v) => typeof v === "string";
export const yesNo: Is = (v) => typeof v === "boolean";
const number: Is = (v) => Number.isFinite(v);
const whole: Is = (v) => Number.isSafeInteger(v) && (v as number) >= 0;
/** A small whole number, as the native window reads them. */
export const counts: Is = (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 2 ** 32;
/** Milliseconds since 1970, up to the year 9999. */
export const when: Is = (v) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 253_402_300_800_000;
/** One that may be missing, where a wrong one is as good as none. */
export const maybe = (is: Is): Is =>
  reads((v) => v === undefined || is(v), (v, at, say) => {
    const got = v === undefined ? v : read(is, v, at, say);
    return got === BAD ? undefined : got;
  });
/** One that may be missing, but never wrong: without it more would be allowed, or it would work somewhere else. */
const limit = (is: Is): Is => (v) => v === undefined || is(v);
/** Where it is wrong or missing, there is something to put in its place. */
const or = (is: Is, make: (v: unknown) => unknown): Is =>
  reads(is, (v, at, say) => {
    const got = v === undefined ? BAD : read(is, v, at, say);
    return got === BAD ? make(v) : got;
  });
const orNull = (is: Is): Is => or((v) => v === null || is(v), () => null);
const listOf = (is: Is, skips: boolean): Is =>
  reads((v) => Array.isArray(v) && v.every((x) => is(x)), (v, at, say) => {
    if (!Array.isArray(v)) return say(at), BAD;
    const got = v.map((x, i) => read(is, x, `${at}[${i}]`, say));
    if (!skips && got.includes(BAD)) return BAD;
    return got.every((x, i) => x === v[i]) ? v : got.filter((x) => x !== BAD);
  });
export const list = (is: Is): Is => listOf(is, false);
/** The ones in a list that are right. */
const some = (is: Is): Is => listOf(is, true);
export const fields = (shape: Shape): Is =>
  reads((v) => isFields(v) && Object.entries(shape).every(([name, is]) => is!(v[name])), (v, at, say) => {
    if (!isFields(v)) return say(at), BAD;
    let out = v;
    for (const [name, is] of Object.entries(shape)) {
      const got = read(is!, v[name], at ? `${at}.${name}` : name, say);
      if (got === BAD) return BAD;
      if (got === v[name]) continue;
      if (out === v) out = { ...v };
      if (got === undefined) delete out[name];
      else out[name] = got;
    }
    return out;
  });

/** Nothing the app writes is nested deeper, and the native window reads no more than twice this. */
const DEEPEST = 64;
export const shallow = (v: unknown, left = DEEPEST): boolean => typeof v !== "object" || v === null || (left > 0 && Object.values(v).every((x) => shallow(x, left - 1)));

type Kind = AgentItem["kind"];
type Of<K extends Kind> = Extract<AgentItem, { kind: K }>;
const EDIT = fields({ path: text, before: text, after: text });
/** Until 2026-11-25 only whether the app sent it was kept, not which of its two notes it is. */
const which = (sent: unknown) => (sent === true ? "file-nudge" : undefined);
const ITEMS: { [K in Kind]: Shape<Of<K>> } = {
  user: {
    ...{ text, at: maybe(when), auto: or(text, which), command: maybe(text), steer: maybe(yesNo), queued: maybe(yesNo), from: maybe(fields({ id: text, title: text })) },
    attachments: maybe(some(fields({ id: text, name: text, size: or(whole, () => 0), kind: text, text, truncated: or(yesNo, () => false), dataUrl: maybe(text), description: maybe(text), describedBy: maybe(text), path: maybe(text) }))),
  },
  assistant: {
    ...{ text, at: maybe(when), reasoning: maybe(text), calls: or(list(fields({ id: text, name: text, arguments: text })), (v) => (v === undefined ? [] : BAD)), streaming: maybe(yesNo), retry: maybe(text), retries: maybe(some(text)) },
    ...{ drafting: maybe(fields({ name: text, path: maybe(text), chars: whole })), reading: maybe(fields({ done: number, total: number })) },
    ...{ usage: maybe(fields({ input: whole, output: whole, cached: maybe(whole) })), model: maybe(text), cost: maybe(number) },
  },
  tool: {
    ...{ callId: text, name: text, args: isFields, status: text, output: text, edit: maybe(EDIT), edits: maybe(some(EDIT)), exitCode: maybe((v) => Number.isSafeInteger(v)), image: maybe(text), artifact: maybe(isFields), app: maybe(isFields) },
    ...{ sub: maybe(reads((v) => items(v), (v, at, say) => read(items, v, at, say))), subagent: maybe(fields({ id: text, agent: text, branch: maybe(text), parent: maybe(text) })), background: maybe(fields({ status: text, report: maybe(text) })) },
    ...{ outputId: maybe(text), notice: maybe(text), onceOnly: limit(yesNo) },
  },
  plan: { plan: text, status: text },
  checkpoint: { snapshot: text, at: maybe(when), label: or(text, () => "") },
  compaction: { at: maybe(when), status: text, text, steps: or(whole, () => 0), error: maybe(text), byApp: maybe(yesNo) },
  error: { text, limit: maybe(yesNo) },
};
const ANY = fields({ id: text, kind: text });
/** The check of its kind. One that only a later version knows is passed over by the host and the window. */
const itemOf = (v: unknown): Is => (ANY(v) && Object.hasOwn(ITEMS, (v as Fields).kind as string) ? fields(ITEMS[(v as Fields).kind as Kind]) : ANY);
const items: Is = list(reads((v) => itemOf(v)(v), (v, at, say) => read(itemOf(v), v, at, say)));

const isContext = fields({
  ...{ project: fields({ id: text, root: text }), model: text, modelInfo: maybe(fields({ id: text })), describer: maybe((v) => v === null || fields({ id: text })(v)), contextTokens: maybe(number), sandbox: limit(yesNo) },
  ...{ platform: maybe(text), extra: maybe(isFields), media: maybe(some(text)), workspace: maybe(fields({ name: text, instructions: text, memories: some(text) })) },
} satisfies Shape<RunContext>);

const KEPT = fields({ text: orNull(text), compaction: orNull(text) });
const SESSION = fields({
  ...{ id: text, projectId: text, title: or(text, () => ""), createdAt: when, updatedAt: when, items, todos: or(some(fields({ content: text, status: text })), () => []), mode: or(text, () => "ask"), workMode: maybe(text) },
  ...{ model: maybe(text), variant: maybe(text), agent: limit(text), workProjectId: limit(text), branch: maybe(text), lead: limit(text), automation: limit(text) },
  ...{ computer: limit(yesNo), local: limit(yesNo), mcpSkills: maybe(some(text)), cloud: limit(fields({ repo: text, commit: text })), unread: maybe(yesNo), archived: maybe(yesNo) },
  goal: maybe(fields({ status: text, objective: text, round: counts, quiet: maybe(counts), reason: maybe(text) })),
  ...{ pluginContext: maybe(text), instructionBaseline: maybe(isFields), projectMap: maybe(KEPT), projectChecks: maybe(KEPT), claim: maybe(fields({ ctx: isContext, attempts: counts })) },
} satisfies Shape<CodeSession>);

const RUN = fields({ at: when, status: text, sessionId: maybe(text), branch: maybe(text), note: maybe(text) } satisfies Shape<AutomationRun>);
const isSchedule: Is = (v) => {
  try {
    return !!checkSchedule(v);
  } catch {
    return false;
  }
};
const AUTOMATION = fields({
  ...{ id: text, name: or(text, () => ""), prompt: text, command: limit(text), script: limit(text), listening: maybe(fields({ ok: yesNo, error: maybe(text) })), ctx: isContext, mode: text },
  ...{ schedule: isSchedule, enabled: yesNo, worktree: limit(yesNo), createdAt: when, nextAt: (v) => v === null || when(v) },
  ...{ lastRun: orNull(RUN), history: maybe(some(RUN)), runs: fields({ day: text, count: counts }) },
} satisfies Shape<Automation>);

/** `wrong`: the fields that were, by name. With no `value` it can't be read, and the last of them is why. */
export interface Read<T> {
  value: T | null;
  wrong: string[];
}
const reader =
  <T>(is: Is) =>
  (v: unknown): Read<T> => {
    if (!shallow(v)) return { value: null, wrong: ["too deep"] };
    const wrong: string[] = [];
    const got = read(is, v, "", (at) => void wrong.push(at || "all of it"));
    return { value: got === BAD ? null : (got as T), wrong };
  };
export const sessionOf = reader<CodeSession>(SESSION);
export const automationOf = reader<Automation>(AUTOMATION);
