/**
 * `ngtr mcp serve` (docs/product/connectors.md#neuralgtr-as-a-connector): NeuralGTR as an MCP server on stdio, so
 * Claude, editors and other AI apps can use the user's NeuralGTR: ask its models (local ones included), list them,
 * search the web and read pages through it. The protocol is web/src/lib/mcp/neuralgtr-server.ts; this file is the
 * transport (one JSON-RPC message per line, MCP's stdio transport) and the calls, which go where ngtr's own go: the
 * account's service, models added with `ngtr models add`, Local Anywhere computers (ngtr.ts sets that up first).
 *
 * stdout carries only protocol messages; anything else goes to stderr, which MCP clients show as the server's log.
 */

import readline from "node:readline";

import { fetchModels, streamCompletion, type ModelInfo } from "@/lib/chat/api-client";
import { localityBlock } from "@/lib/chat/context";
import { neuralgtrServer, type ServerDeps } from "@/lib/mcp/neuralgtr-server";
import { identityBlock } from "@/lib/models/identity";
import { chooseModel } from "@/lib/models/model-choice";
import { productsBlock } from "@/lib/models/products";
import { runWebTool } from "@/lib/tools/web-tools";

import { pickModel } from "./sessions.js";

/** The prompt of a model answering another AI app through NeuralGTR. */
export function servedSystem(model: ModelInfo | string, extra: string, now: Date): string {
  const o = Intl.DateTimeFormat().resolvedOptions();
  return [
    identityBlock(model, "chat", "ngtr"),
    productsBlock({ here: "ngtr" }),
    localityBlock({ now, timeZone: o.timeZone || "UTC", locale: process.env.LANG?.split(".")[0]?.replace("_", "-") || o.locale || "en-US", location: "" }),
    "This message comes through NeuralGTR's MCP server: another AI app the user works in sent it for them and passes your reply on. Answer with the result itself, complete, in Markdown; there is no follow-up in this conversation.",
    extra,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The calls, made the way ngtr makes its own (fetch is ngtr's router by now). */
export function servedDeps(version: string): ServerDeps {
  let cached: { at: number; list: Promise<ModelInfo[]> } | null = null;
  const models = () => {
    if (!cached || Date.now() - cached.at > 60_000) {
      cached = { at: Date.now(), list: fetchModels() };
      cached.list.catch(() => (cached = null));
    }
    return cached.list;
  };
  return {
    version,
    models: async () => (await models()).map((m) => ({ id: m.id, where: m.provider?.label ?? "NeuralGTR", ...(m.context_length ? { context: m.context_length } : {}) })),
    ask: async (o, signal) => {
      const list = await models();
      const picked = o.model ? pickModel(list, o.model) : { model: chooseModel(list, "", true) };
      if ("error" in picked) throw new Error(picked.error);
      const model = picked.model;
      if (!model) throw new Error("No model is available: add one in NeuralGTR or sign in with ngtr login.");
      if (!list.some((m) => m.id === model)) throw new Error(`There is no model ${model}. list_models shows them.`);
      const info = list.find((m) => m.id === model);
      let reply = "";
      await streamCompletion(
        {
          model,
          messages: [
            { role: "system", content: servedSystem(info ?? model, o.system, new Date()) },
            { role: "user", content: o.prompt },
          ],
          web_search: o.search === "off" ? false : o.search,
        },
        {
          onDelta: (d) => (reply += d),
          onReasoning: () => {},
          onSearch: () => {},
          onRetry: () => {},
          onRestart: () => (reply = ""),
          onFinish: () => {},
        },
        signal,
      );
      return { model, reply: reply.trim() };
    },
    web: (tool, args, signal) => runWebTool(tool, args, signal),
  };
}

/** Serves on stdin/stdout until stdin closes. */
export async function serveMcp(version: string): Promise<void> {
  const server = neuralgtrServer(servedDeps(version));
  const send = (m: unknown) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  const pending = new Set<Promise<void>>();
  process.stderr.write(`ngtr ${version}: NeuralGTR's MCP server is running on stdio.\n`);
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error." } });
      continue;
    }
    // Calls run side by side: a long ask_model doesn't hold up a ping or a cancel.
    const p = server.handle(message).then((reply) => void (reply && send(reply)));
    pending.add(p);
    void p.finally(() => pending.delete(p));
  }
  await Promise.all(pending);
}
