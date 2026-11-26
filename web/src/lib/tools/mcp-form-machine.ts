/**
 * An MCP server's input form (elicitation, docs/product/desktop.md#input-forms-from-mcp-servers), as the desktop app's
 * window shows it. The main process sends each form (`mcp:form`) and checks the answer again against the form the server
 * sent (desktop/src/code/mcp.ts `checkFormAnswer`); this is the page's side: a queue of forms, the one shown, and
 * sending the answer. Pure, so it is tested.
 */

export interface McpFormField {
  name: string;
  type: "string" | "number" | "integer" | "boolean";
  title: string;
  description: string;
  required: boolean;
  options?: string[];
  labels?: string[];
  format?: "email" | "uri" | "date" | "date-time";
  min?: number;
  max?: number;
  default?: string | number | boolean;
}

export interface McpForm {
  id: string;
  server: string;
  message: string;
  fields: McpFormField[];
}

export type Values = Record<string, string | boolean>;
export type FormAction = "accept" | "decline" | "cancel";

export type FormState =
  | { status: "idle" }
  | { status: "open"; form: McpForm; values: Values; error: string | null; queue: McpForm[] }
  | { status: "sending"; form: McpForm; values: Values; action: FormAction; queue: McpForm[] };

export type FormEvent =
  | { type: "received"; form: McpForm }
  /** The main process closed it: answered in another window, or the call it belonged to ended. */
  | { type: "closed"; id: string }
  | { type: "edit"; name: string; value: string | boolean }
  | { type: "send"; action: FormAction }
  | { type: "sent"; id: string }
  | { type: "failed"; id: string; error: string };

/** The starting values: each field's default, else empty (a yes/no field starts as no). */
export function initialValues(form: McpForm): Values {
  return Object.fromEntries(form.fields.map((f) => [f.name, f.default !== undefined ? (typeof f.default === "boolean" ? f.default : String(f.default)) : f.type === "boolean" ? false : ""]));
}

/** What goes to the main process: numbers as numbers, empty fields left out. */
export function contentOf(form: McpForm, values: Values): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const f of form.fields) {
    const v = values[f.name];
    if (v === undefined || v === "") continue;
    if (f.type === "boolean") out[f.name] = v === true;
    else if (f.type === "number" || f.type === "integer") out[f.name] = Number(v);
    else out[f.name] = String(v);
  }
  return out;
}

const show = (form: McpForm, queue: McpForm[]): FormState => ({ status: "open", form, values: initialValues(form), error: null, queue });
const next = (queue: McpForm[]): FormState => (queue.length ? show(queue[0], queue.slice(1)) : { status: "idle" });

export function transition(s: FormState, ev: FormEvent): FormState {
  switch (ev.type) {
    case "received":
      if (s.status === "idle") return show(ev.form, []);
      return { ...s, queue: [...s.queue, ev.form] };
    case "closed":
      if (s.status === "idle") return s;
      if (s.form.id === ev.id) return next(s.queue);
      return s.queue.some((f) => f.id === ev.id) ? { ...s, queue: s.queue.filter((f) => f.id !== ev.id) } : s;
    case "edit":
      return s.status === "open" ? { ...s, values: { ...s.values, [ev.name]: ev.value }, error: null } : s;
    case "send":
      return s.status === "open" ? { status: "sending", form: s.form, values: s.values, action: ev.action, queue: s.queue } : s;
    case "sent":
      return s.status === "sending" && s.form.id === ev.id ? next(s.queue) : s;
    case "failed":
      return s.status === "sending" && s.form.id === ev.id ? { status: "open", form: s.form, values: s.values, error: ev.error, queue: s.queue } : s;
  }
}

/** A form message from the main process, checked; null for anything else. */
export function readFormMessage(v: unknown): FormEvent | null {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  if (typeof o.id !== "string") return null;
  if (o.closed === true) return { type: "closed", id: o.id };
  if (typeof o.server !== "string" || typeof o.message !== "string" || !Array.isArray(o.fields)) return null;
  return { type: "received", form: { id: o.id, server: o.server, message: o.message, fields: o.fields as McpFormField[] } };
}
