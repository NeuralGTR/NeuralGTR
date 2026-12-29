/**
 * Tool-call repair (docs/product/web.md#tool-call-repair), shared by chats (hooks/use-chat.ts) and NeuralGTR
 * Code (lib/agent/loop.ts). Models we didn't fine-tune, small ones most of all, make the same few slips: the
 * arguments as a JSON string inside the JSON, `"20"` for 20, `null` for an optional field, a field the tool
 * doesn't have, a code fence around the JSON, or a tool name from another harness (`bash`). Each is fixed
 * here only where the offered tool's schema makes the fix unambiguous; anything else goes to the tool as
 * the model sent it, so its own error tells the model what to change.
 */

/** The OpenAI tool spec shape both chats and Code use. */
export interface ToolSchema {
  type: "function";
  function: { name: string; parameters?: Record<string, unknown> };
}

export type RepairResult =
  | { ok: true; name: string; args: Record<string, unknown>; /** The arguments as JSON, to send back with the call. */ json: string; fixes: string[] }
  | { ok: false; name: string; error: string };

const SHELL = ["bash", "shell", "run_shell", "execute_command", "exec", "terminal", "run_terminal_cmd", "run_bash"];

/**
 * Names other harnesses (and the training data of many open models) use for the same tool, by the
 * tool's name here, in order: the first offered one wins (Code's `run_command` before the computer's
 * `run_terminal`). A name is only mapped when the model's name itself isn't offered. Names that could
 * mean two tools ("search": the web or the project?) are left out.
 */
const ALIASES: [string, string[]][] = [
  ["run_command", SHELL],
  ["run_terminal", [...SHELL, "run_command"]],
  ["read_file", ["read", "view", "cat", "open_file", "view_file"]],
  ["read_computer_file", ["read_file", "read", "cat", "view_file"]],
  ["write_file", ["write", "create_file", "write_to_file"]],
  ["write_computer_file", ["write_file", "write", "create_file"]],
  ["edit_file", ["edit", "str_replace", "replace_in_file", "str_replace_editor"]],
  ["list_dir", ["ls", "list_files", "list_directory"]],
  ["list_computer_dir", ["list_dir", "ls", "list_files", "list_directory"]],
  ["grep", ["search_files", "grep_search", "ripgrep", "rg"]],
  ["run_python", ["python", "execute_python", "code_interpreter", "run_code", "exec_python", "python_interpreter", "ipython"]],
  ["web_search", ["search_web", "google_search", "brave_search", "internet_search", "browser_search", "websearch"]],
  ["fetch_url", ["fetch", "browse", "read_url", "web_fetch", "fetch_page", "get_url", "open_page"]],
];

const normalName = (s: string) =>
  s
    .trim()
    .replace(/^(functions|tools?)[.:]/i, "")
    .replace(/[-\s]+/g, "_")
    .toLowerCase();

/** The offered tool a model's call name means, or null. */
export function resolveToolName(name: string, offered: readonly string[]): string | null {
  if (offered.includes(name)) return name;
  const n = normalName(name);
  const exact = offered.find((o) => o.toLowerCase() === n);
  if (exact) return exact;
  for (const [real, aliases] of ALIASES) if (aliases.includes(n) && offered.includes(real)) return real;
  return null;
}

type Schema = { type?: unknown; properties?: Record<string, Schema>; required?: unknown; additionalProperties?: unknown; items?: Schema; enum?: unknown };

const types = (s: Schema | undefined): string[] => (Array.isArray(s?.type) ? (s.type as string[]) : typeof s?.type === "string" ? [s.type] : []);

/** The model's argument text as a value: JSON, JSON in a code fence, or JSON encoded twice. */
function parseValue(raw: string, fixes: string[]): { value: unknown } | null {
  let text = raw.trim();
  if (!text) return { value: {} };
  const fence = /^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i.exec(text);
  if (fence) {
    text = fence[1].trim();
    fixes.push("code fence");
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  // `"{\"query\": \"x\"}"`: the object sent as a JSON string.
  if (typeof value === "string") {
    const inner = value.trim();
    if (inner.startsWith("{") && inner.endsWith("}")) {
      try {
        value = JSON.parse(inner);
        fixes.push("arguments sent as a string");
      } catch {
        /* a plain string: see below */
      }
    }
  }
  return { value };
}

/** One value coerced to its schema type where that is unambiguous; unchanged otherwise. */
function coerce(v: unknown, s: Schema | undefined, path: string, fixes: string[]): unknown {
  const t = types(s);
  if (!t.length) return v;
  if (typeof v === "string") {
    const trimmed = v.trim();
    if ((t.includes("integer") || t.includes("number")) && !t.includes("string") && /^-?\d+(\.\d+)?$/.test(trimmed)) {
      const n = Number(trimmed);
      if (t.includes("number") || Number.isInteger(n)) {
        fixes.push(`${path} as a number`);
        return n;
      }
    }
    if (t.includes("boolean") && !t.includes("string") && /^(true|false)$/i.test(trimmed)) {
      fixes.push(`${path} as a boolean`);
      return trimmed.toLowerCase() === "true";
    }
    if ((t.includes("array") || t.includes("object")) && !t.includes("string") && /^[[{]/.test(trimmed)) {
      try {
        const parsed = JSON.parse(trimmed) as unknown;
        if ((Array.isArray(parsed) && t.includes("array")) || (parsed && typeof parsed === "object" && !Array.isArray(parsed) && t.includes("object"))) {
          fixes.push(`${path} as JSON`);
          return coerce(parsed, s, path, fixes);
        }
      } catch {
        /* left as it is */
      }
    }
    return v;
  }
  if ((typeof v === "number" || typeof v === "boolean") && t.includes("string") && t.length === 1) {
    fixes.push(`${path} as text`);
    return String(v);
  }
  if (Array.isArray(v) && t.includes("array") && s?.items) return v.map((x, i) => coerce(x, s.items, `${path}[${i}]`, fixes));
  if (v && typeof v === "object" && !Array.isArray(v) && t.includes("object") && s?.properties) return fixObject(v as Record<string, unknown>, s, path, fixes);
  return v;
}

function fixObject(obj: Record<string, unknown>, s: Schema, path: string, fixes: string[]): Record<string, unknown> {
  const props = s.properties ?? {};
  const required = Array.isArray(s.required) ? (s.required as string[]) : [];
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    const at = path ? `${path}.${k}` : k;
    if (!(k in props)) {
      // Only dropped when the schema says no other fields: an open schema may want them.
      if (s.additionalProperties === false) {
        fixes.push(`dropped unknown ${at}`);
        continue;
      }
      out[k] = v;
      continue;
    }
    // `null` for an optional field means "not given".
    if (v === null && !required.includes(k) && !types(props[k]).includes("null")) {
      fixes.push(`dropped null ${at}`);
      continue;
    }
    out[k] = coerce(v, props[k], at, fixes);
  }
  return out;
}

/**
 * Repairs one call against the tools offered: the name, then the arguments. A call that can't be made
 * into an object (not JSON at all) or names no offered tool comes back as an error for the model.
 */
export function repairToolCall(call: { name: string; arguments: string }, tools: readonly ToolSchema[]): RepairResult {
  const offered = tools.map((t) => t.function.name);
  const name = resolveToolName(call.name, offered);
  if (!name) return { ok: false, name: call.name, error: `${call.name} isn't available here. Use only the tools you were given.` };
  const fixes: string[] = name === call.name ? [] : [`${call.name} → ${name}`];
  const schema = (tools.find((t) => t.function.name === name)?.function.parameters ?? {}) as Schema;
  const required = Array.isArray(schema.required) ? (schema.required as string[]) : [];
  // The one required field, when it takes text: plain text sent instead of JSON is that field (apply_patch's patch
  // written out as is, the way some models were trained), and so is a lone field under another name (`input`).
  const soleText = required.length === 1 && types(schema.properties?.[required[0]]).includes("string") ? required[0] : null;
  const raw = (call.arguments ?? "").trim();
  const parsed = parseValue(raw, fixes) ?? (soleText && raw && !/^[[{"]/.test(raw) ? (fixes.push(`plain text as ${soleText}`), { value: { [soleText]: raw } }) : null);
  if (!parsed) return { ok: false, name, error: "The arguments were not valid JSON. Call the tool again with a JSON object." };
  let value = parsed.value;
  // A bare value for a tool with one required field: `"cats"` for web_search is {"query": "cats"}.
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    if (required.length !== 1 || value === null) return { ok: false, name, error: "The arguments must be a JSON object. Call the tool again with one." };
    fixes.push(`bare value as ${required[0]}`);
    value = { [required[0]]: value };
  }
  const given = Object.keys(value as Record<string, unknown>);
  if (soleText && given.length === 1 && !(given[0] in (schema.properties ?? {})) && typeof (value as Record<string, unknown>)[given[0]] === "string") {
    fixes.push(`${given[0]} → ${soleText}`);
    value = { [soleText]: (value as Record<string, unknown>)[given[0]] };
  }
  const args = fixObject(value as Record<string, unknown>, schema, "", fixes);
  return { ok: true, name, args, json: fixes.length ? JSON.stringify(args) : call.arguments || "{}", fixes };
}
