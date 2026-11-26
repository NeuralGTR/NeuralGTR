import { describe, expect, it } from "vitest";

import type { StreamHandlers } from "@/lib/chat/api-client";

import { runAgent, type AgentItem } from "./loop";
import { runScriptInHost } from "./node/script-engine";
import { SCRIPT_LIMITS, type ScriptCall } from "./script";
import { needsApproval, toolsFor } from "./tools";

// Code mode's script runner (docs/product/desktop.md#code-mode): the script reaches only tools.*, console.log and its
// return value; each tool call goes back to the caller one at a time, and a failing call throws inside the script.

const files: Record<string, string> = { "a.ts": "export const a = 1;\n", "b.ts": "export const b = 2;\n" };
const fake = (seen: string[] = []): ScriptCall => async (name, args) => {
  seen.push(`${name} ${JSON.stringify(args)}`);
  if (name === "read_file") {
    const f = files[String(args.path)];
    if (f === undefined) throw new Error(`No such file: ${String(args.path)}`);
    return f;
  }
  return "ok";
};
const run = (source: string, call: ScriptCall = fake(), signal = new AbortController().signal) => runScriptInHost(source, { tools: ["read_file", "grep"], call, signal });

describe("runScript", () => {
  it("returns what the script logs and returns, for each kind of ending", async () => {
    // [script, ok, output matches]
    const cases: [string, boolean, RegExp][] = [
      ["console.log('hi', 2, {x: 1}); return [1, 2];", true, /^hi 2 \{\n {2}"x": 1\n\}\nReturned: \[\n {2}1,\n {2}2\n\]$/],
      ["return 'plain';", true, /^Returned: plain$/],
      ["async function () { return 'wrapped'; }", true, /^Returned: wrapped$/],
      ["async () => 'arrow'", true, /^Returned: arrow$/],
      ["function two() { return 2; }\nreturn two() * 2;", true, /^Returned: 4$/],
      ["function two() { return 2; }\nif (two()) { return 'body'; }", true, /^Returned: body$/],
      ["const x = 1;", true, /without logging or returning/],
      ["throw new Error('bad input');", false, /^Error: bad input$/],
      ["console.log('before'); undefinedFunction();", false, /^before\nError: ReferenceError: .*undefinedFunction/],
      ["this is not javascript", false, /^Error: SyntaxError/],
      ["while (true) {}", false, new RegExp(`more than ${SCRIPT_LIMITS.cpuMs / 1000} seconds`)],
    ];
    for (const [source, ok, out] of cases) {
      const r = await run(source);
      expect(r.ok, source).toBe(ok);
      expect(r.output, source).toMatch(out);
    }
  }, 20_000);

  it("calls the tools one at a time, in order, also from Promise.all", async () => {
    const seen: string[] = [];
    let active = 0;
    let most = 0;
    const call: ScriptCall = async (name, args) => {
      active++;
      most = Math.max(most, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return fake(seen)(name, args);
    };
    const r = await run("const [a, b] = await Promise.all([tools.read_file({path: 'a.ts'}), tools.read_file({path: 'b.ts'})]); return a + b;", call);
    expect(r).toEqual({ ok: true, output: "Returned: export const a = 1;\nexport const b = 2;\n" });
    expect(seen).toEqual(['read_file {"path":"a.ts"}', 'read_file {"path":"b.ts"}']);
    expect(most).toBe(1);
  });

  it("throws a failed call inside the script, where it can be caught", async () => {
    const r = await run("try { await tools.read_file({path: 'nope.ts'}); } catch (e) { return 'caught: ' + e.message; }");
    expect(r).toEqual({ ok: true, output: "Returned: caught: No such file: nope.ts" });
    const uncaught = await run("await tools.read_file({path: 'nope.ts'}); return 'not here';");
    expect(uncaught).toEqual({ ok: false, output: "Error: No such file: nope.ts" });
  });

  it("has no tools but the ones given, and nothing of the host (no require, process, fetch or timers)", async () => {
    const seen: string[] = [];
    const r = await run(
      "return [typeof tools.read_file, typeof tools.run_command, typeof require, typeof process, typeof fetch, typeof setTimeout, typeof globalThis.window];",
      fake(seen),
    );
    expect(r.output).toBe(`Returned: ${JSON.stringify(["function", "undefined", "undefined", "undefined", "undefined", "undefined", "undefined"], null, 2)}`);
    expect(seen).toEqual([]);
  });

  it("refuses arguments that aren't one object, and more calls than the limit", async () => {
    const bad = await run("return await tools.read_file('a.ts');");
    expect(bad.output).toMatch(/takes one object of arguments/);
    const seen: string[] = [];
    const many = await run(`for (let i = 0; i <= ${SCRIPT_LIMITS.calls}; i++) await tools.grep({pattern: 'x' + i});`, fake(seen));
    expect(many.ok).toBe(false);
    expect(many.output).toMatch(new RegExp(`at most ${SCRIPT_LIMITS.calls} tool calls`));
    expect(seen).toHaveLength(SCRIPT_LIMITS.calls);
  });

  it("ends at once when stopped while a call is waited on (an approval)", async () => {
    const stop = new AbortController();
    const call: ScriptCall = () => new Promise(() => undefined);
    const r = run("await tools.grep({pattern: 'x'}); return 'never';", call, stop.signal);
    setTimeout(() => stop.abort(), 10);
    expect(await r).toEqual({ ok: false, output: "Stopped." });
  });
});

describe("run_script in the agent loop", () => {
  type Tool = Extract<AgentItem, { kind: "tool" }>;
  const script = `const a = await tools.read_file({path: 'a.ts'});
try { await tools.edit_file({path: 'a.ts', old_string: '1', new_string: '2'}); } catch (e) { console.log('edit:', e.message); }
try { await tools.run_command({command: 'rm -rf build'}); } catch (e) { console.log('rm:', e.message); }
return a.length;`;
  const loop = (answers: Record<string, "once" | "deny">, withScripts = true) => {
    let step = 0;
    const asked: { id: string; name: string }[] = [];
    const ran: string[] = [];
    let offered: string[] = [];
    let last: AgentItem[] = [];
    const complete = async (body: Record<string, unknown>, h: StreamHandlers) => {
      if (step === 0) offered = (body.tools as { function: { name: string } }[]).map((t) => t.function.name);
      const calls = step++ === 0 ? [{ id: "c1", name: "run_script", arguments: JSON.stringify({ script }) }] : [];
      if (!calls.length) h.onDelta("Done.");
      h.onFinish("stop", null, calls);
    };
    const run = runAgent({
      items: [{ kind: "user", id: "u", text: "go", at: 0 }],
      system: "sys",
      model: "m",
      mode: () => "ask",
      contextTokens: 32_000,
      runScript: withScripts ? runScriptInHost : undefined,
      needsApproval: (name, args) => needsApproval(name, args, "ask", { rules: [] }),
      blocked: (name, args) => (name === "run_command" && String(args.command).startsWith("rm ") ? "A deny rule covers rm." : null),
      approve: async (t) => {
        asked.push({ id: t.id, name: t.name });
        return answers[t.name] ?? "deny";
      },
      exec: async (name, args) => {
        ran.push(name);
        return name === "edit_file" ? { output: "Edited.", edit: { path: String(args.path), before: "1", after: "2" } } : { output: "export const a = 1;" };
      },
      onTodos: () => undefined,
      update: (items) => (last = items),
      signal: new AbortController().signal,
      complete,
    });
    return { run, asked, ran, offered: () => offered, last: () => last };
  };

  it("asks about each call inside on the run_script card, and applies deny rules per call", async () => {
    // [the user's answer to edit_file, edit ran, the script's log line, the run_script item's edits]
    const cases: ["once" | "deny", boolean, RegExp, number][] = [
      ["once", true, /^rm: A deny rule covers rm\.\nReturned: 19$/, 1],
      ["deny", false, /^edit: The user declined edit_file\.\nrm: A deny rule covers rm\.\nReturned: 19$/, 0],
    ];
    for (const [answer, edited, out, edits] of cases) {
      const t = loop({ edit_file: answer });
      const { items } = await t.run;
      const card = items.find((it): it is Tool => it.kind === "tool" && it.name === "run_script")!;
      // Reads aren't asked about; the edit is, once, on the card the user sees; the denied rm is never asked or run.
      expect(t.asked).toEqual([{ id: card.id, name: "edit_file" }]);
      expect(t.ran).toEqual(edited ? ["read_file", "edit_file"] : ["read_file"]);
      expect(card.status).toBe("done");
      expect(card.output).toMatch(out);
      expect(card.sub?.map((s) => (s as Tool).status)).toEqual(["done", edited ? "done" : "denied", "error"]);
      expect(card.edits ?? []).toHaveLength(edits);
    }
  });

  it("is offered only with code mode on", async () => {
    expect(toolsFor("ask", { codeMode: true }).some((t) => t.function.name === "run_script")).toBe(true);
    const off = loop({}, false);
    await off.run;
    expect(off.offered()).not.toContain("run_script");
    // Not offered, so the model's call never runs.
    expect(off.ran).toEqual([]);
  });
});
