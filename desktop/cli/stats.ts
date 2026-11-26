import { sessionStats } from "@/lib/agent/stats";
import type { CodeSession } from "@/lib/agent/protocol";
import { formatCost, replyCost } from "@/lib/chat/chat-usage";
import type { ModelPricing } from "@/lib/models/catalog";

/**
 * `ngtr stats`: what the saved sessions did, by model, with the providers' own token counts where they sent them,
 * and their cost at `prices` (the server's model list, from the model catalog) for models that have one.
 */
export function statsText(sessions: readonly CodeSession[], where: string, prices: Readonly<Record<string, ModelPricing>> = {}): string {
  if (!sessions.length) return `No sessions in ${where} yet.\n`;
  const rows = new Map<string, { sessions: number; turns: number; tools: number; files: number; input: number; output: number; cached: number }>();
  for (const s of sessions) {
    const model = s.model ?? "(no model)";
    const st = sessionStats(s.items);
    const r = rows.get(model) ?? { sessions: 0, turns: 0, tools: 0, files: 0, input: 0, output: 0, cached: 0 };
    r.sessions++;
    r.turns += st.turns;
    r.tools += st.toolCalls;
    r.files += st.filesChanged;
    r.input += st.usage.input;
    r.output += st.usage.output;
    r.cached += st.usage.cached;
    rows.set(model, r);
  }
  const total = [...rows.values()].reduce((t, r) => {
    for (const k of Object.keys(t) as (keyof typeof t)[]) t[k] += r[k];
    return t;
  }, { sessions: 0, turns: 0, tools: 0, files: 0, input: 0, output: 0, cached: 0 });
  const n = (v: number) => v.toLocaleString("en-US");
  // Cost is linear in the token counts, so a model's totals price the same as its replies one by one.
  const costs = new Map([...rows].flatMap(([m, r]) => (prices[m] ? [[m, replyCost(r.input, r.output, prices[m], r.cached)] as const] : [])));
  const cost = (name: string) => {
    if (name !== "Total") return costs.has(name) ? formatCost(costs.get(name)!) : "-";
    const sum = [...costs.values()].reduce((a, b) => a + b, 0);
    return costs.size ? `${costs.size < rows.size ? "≥" : ""}${formatCost(sum)}` : "-";
  };
  const line = (name: string, r: typeof total) =>
    `${name.padEnd(width)}  ${n(r.sessions).padStart(8)}  ${n(r.turns).padStart(8)}  ${n(r.tools).padStart(10)}  ${n(r.files).padStart(6)}  ${n(r.input).padStart(12)}  ${n(r.output).padStart(10)}  ${(r.input ? `${Math.round((r.cached / r.input) * 100)}%` : "-").padStart(6)}  ${cost(name).padStart(9)}`;
  const names = [...rows.keys()].sort((a, b) => rows.get(b)!.input + rows.get(b)!.output - (rows.get(a)!.input + rows.get(a)!.output));
  const width = Math.max(5, ...names.map((m) => m.length));
  const first = Math.min(...sessions.map((s) => s.createdAt));
  return [
    `Sessions in ${where} since ${new Date(first).toISOString().slice(0, 10)}`,
    "",
    `${"Model".padEnd(width)}  ${"Sessions".padStart(8)}  ${"Messages".padStart(8)}  ${"Tool calls".padStart(10)}  ${"Files".padStart(6)}  ${"Tokens in".padStart(12)}  ${"Tokens out".padStart(10)}  ${"Cached".padStart(6)}  ${"Cost".padStart(9)}`,
    ...names.map((m) => line(m, rows.get(m)!)),
    ...(names.length > 1 ? [line("Total", total)] : []),
    "",
    "Tokens are the providers' own counts; replies from before ngtr kept them, or from servers that don't send them, count 0.",
    "Cost uses the model catalog's list prices (models.dev); - is a model without one (ours, a custom server). ≥: the total leaves those out.",
    "",
  ].join("\n");
}
