"use client";

import { useState, useSyncExternalStore } from "react";

import { DEFAULT_CODE_SETTINGS, STEP_LIMITS, codeSettings, onCodeSettings, resetCodeSettings, setCodeSettings, type CodeSettings } from "@/lib/agent/code-settings";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { allowedMode, modesFor } from "@/lib/managed-policy";
import { RulesEditor } from "@/components/code/rules-editor";
import { askToNotify, canNotify } from "@/lib/agent/attention-client";
import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";

import { BrowserExtensionSettings } from "./browser-extension-settings";
import { HooksEditor } from "./hooks-settings";
import { McpEditor } from "./mcp-settings";
import { PhonesSettings } from "./phones-settings";
import { PluginsSettings } from "./plugins-settings";
import { Row, Switch, input, secondaryBtn } from "./settings-controls";

const key = () => JSON.stringify(codeSettings());

/**
 * Settings → Code (docs/product/desktop.md#settings): defaults for new sessions and how the agent works.
 * The sandbox, project paths and the computer-access question are fixed in the desktop app and aren't here.
 */
export function CodeSettingsSection() {
  const { policy } = useManagedPolicy();
  const s = JSON.parse(useSyncExternalStore(onCodeSettings, key, () => JSON.stringify(DEFAULT_CODE_SETTINGS))) as CodeSettings;
  const desktop = useDesktopBridge();
  const [instructions, setInstructions] = useState<string | null>(null);
  const set = (change: Partial<CodeSettings>) => setCodeSettings(change);

  return (
    <>
      <Row title="Permissions for new sessions" hint="How much the agent may do without asking. Each session can change it; full auto runs commands only inside the sandbox.">
        <select
          value={allowedMode(policy, s.defaultMode)}
          onChange={(e) => set({ defaultMode: e.target.value as CodeSettings["defaultMode"] })}
          aria-label="Permissions for new sessions"
          className="max-w-56 rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted"
        >
          {modesFor(policy).map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </Row>
      <Row
        title="Computer access in new sessions"
        hint="Terminal commands and files outside the project. The app asks you before every one, whatever this says; keys and credentials stay blocked."
      >
        <Switch checked={s.computer} onChange={(v) => set({ computer: v })} label="Computer access in new sessions" />
      </Row>
      <Row title="Instructions for every project" hint="Your own rules, sent with every task after the project's AGENTS.md (which wins where they differ)." stack>
        <textarea
          value={instructions ?? s.instructions}
          onChange={(e) => setInstructions(e.target.value)}
          onBlur={() => {
            if (instructions !== null) set({ instructions });
            setInstructions(null);
          }}
          rows={5}
          placeholder="e.g. Write commit messages in the imperative. Prefer small functions. Always run the tests before finishing."
          aria-label="Instructions for every project"
          className={`${input} resize-y`}
        />
      </Row>
      <Row title="Steps per message" hint={`Model calls the agent makes for one message before it stops and waits for you (${STEP_LIMITS.min}–${STEP_LIMITS.max}).`}>
        <StepsInput value={s.maxSteps} onChange={(n) => set({ maxSteps: n })} label="Steps per message" />
      </Row>
      <Row
        title="Usage limits"
        hint="Caps on what the agent may use, counted from the providers' own token counts (subagents included) and the catalog's list prices. Past 80% the session says so; at a cap the turn stops before its next model call. Empty or 0 is no cap."
        stack
      >
        <div className="grid gap-2 sm:grid-cols-3">
          <CapInput value={s.limits.turnTokens} onChange={(n) => set({ limits: { ...s.limits, turnTokens: n } })} label="Tokens per turn" placeholder="e.g. 500000" />
          <CapInput value={s.limits.sessionTokens} onChange={(n) => set({ limits: { ...s.limits, sessionTokens: n } })} label="Tokens per session" placeholder="e.g. 5000000" />
          <CapInput value={s.limits.sessionCost} onChange={(n) => set({ limits: { ...s.limits, sessionCost: n } })} label="Dollars per session" placeholder="e.g. 5" step={0.5} />
        </div>
      </Row>
      <Row title="Sound when Code needs you" hint="A short sound when a session needs your answer or finishes its turn, while you're looking at another window or tab.">
        <Switch checked={s.attention.sound} onChange={(v) => set({ attention: { ...s.attention, sound: v } })} label="Sound when Code needs you" />
      </Row>
      <Row
        title="Notification when Code needs you"
        hint={
          desktop || canNotify()
            ? "A system notification when a session needs your answer or finishes its turn, while you're looking elsewhere. Clicking it brings the app back."
            : "A system notification when a session needs your answer or finishes. This page needs HTTPS for notifications; the sound still works."
        }
      >
        <Switch
          checked={s.attention.notify}
          onChange={(v) => {
            set({ attention: { ...s.attention, notify: v } });
            // A web page needs the browser's permission, asked from this click; the desktop app shows its own.
            if (v && !desktop) void askToNotify();
          }}
          label="Notification when Code needs you"
        />
      </Row>
      <Row
        title="Permission rules"
        hint="Your own allow and deny rules for every project. They come after a project's rules (Inspector → Permission rules) and before your organization's; the last rule that matches a call decides it. Allow skips the question, except for commits, merges and computer access; deny refuses the call in every mode."
        stack
      >
        <RulesEditor rules={s.rules} onChange={(rules) => set({ rules })} empty="None. Add one, e.g. Deny git push *." />
      </Row>
      <Row title="Subagents" hint="Let the agent hand research to read-only helpers that explore in parallel and report back.">
        <Switch checked={s.subagents} onChange={(v) => set({ subagents: v })} label="Subagents" />
      </Row>
      {s.subagents && (
        <Row title="Steps per subagent" hint={`How far one helper may go before it reports what it found (${STEP_LIMITS.min}–${STEP_LIMITS.max}).`}>
          <StepsInput value={s.subagentSteps} onChange={(n) => set({ subagentSteps: n })} label="Steps per subagent" />
        </Row>
      )}
      <Row
        title="Sessions that work together"
        hint="Sessions in a project see what the others are doing, message each other and never edit the same file at once. A session can lead a big task: it starts helper sessions, each in its own worktree, and merges their work. You approve each helper (unless in full auto) and each merge."
      >
        <Switch checked={s.team} onChange={(v) => set({ team: v })} label="Sessions that work together" />
      </Row>
      <Row title="Code mode" hint="Let the agent write a short script that calls several tools in one step. Each call in it is still checked and asked about on its own.">
        <Switch checked={s.codeMode} onChange={(v) => set({ codeMode: v })} label="Code mode" />
      </Row>
      {s.codeMode && (
        <Row
          title="MCP servers listed directly"
          hint="In Code mode, MCP tools are reached from the agent's scripts instead of every tool's description going with every message. Name the servers whose tools should still be listed one by one, separated by commas."
        >
          <NamesInput value={s.mcpDirect} onChange={(names) => set({ mcpDirect: names })} label="MCP servers listed directly" placeholder="github, docs" />
        </Row>
      )}
      <Row
        title="Keep the prompt cache warm"
        hint="While a session waits for you, send a tiny keep-alive just before the provider's prompt cache runs out (Anthropic and OpenAI), for up to 30 minutes after your last message. Each one is billed as a cached read of the conversation, usually cheaper than writing the cache again; it stops after a cache miss."
      >
        <Switch checked={s.cacheWarming} onChange={(v) => set({ cacheWarming: v })} label="Keep the prompt cache warm" />
      </Row>
      <Row title="Web search in Code" hint="web_search and fetch_url, for docs, error messages and package versions. Run by this app's server, like in chats.">
        <Switch checked={s.web} onChange={(v) => set({ web: v })} label="Web search in Code" />
      </Row>
      <Row title="Agent browser" hint="A browser the agent uses to check your dev server or the project's pages: read them, click, type, take screenshots, read the console. You watch it in the Inspector's Browser tab. Only this computer's servers and the project's files.">
        <Switch checked={s.browser} onChange={(v) => set({ browser: v })} label="Agent browser" />
      </Row>
      <Row title="Checkpoints" hint="Save the project before each message, so you can rewind to it. Off saves a little time on big projects; rewind is then not available.">
        <Switch checked={s.checkpoints} onChange={(v) => set({ checkpoints: v })} label="Checkpoints" />
      </Row>
      <Row title="Subfolder instructions" hint="When the agent works in a folder with its own AGENTS.md, add it to what the agent sees (once per session). The project's root AGENTS.md is always read first.">
        <Switch checked={s.nestedInstructions} onChange={(v) => set({ nestedInstructions: v })} label="Subfolder instructions" />
      </Row>
      <Row
        title="Format after edits"
        hint="Run the project's own formatter on each file the agent writes: Prettier or Ruff when the project is set up for them, gofmt for Go, rustfmt in a Cargo project. Runs in the sandbox; projects without a formatter are left as they are."
      >
        <Switch checked={s.format} onChange={(v) => set({ format: v })} label="Format after edits" />
      </Row>
      <Row
        title="Check after edits"
        hint="After the agent writes a file, the project's language server checks it and its errors go back to the agent, so it can fix them right away: TypeScript and JavaScript, Python (Pyright or python-lsp-server), Rust, Go, C and C++, where the server is installed. Runs in the sandbox when it's on."
      >
        <Switch checked={s.diagnostics} onChange={(v) => set({ diagnostics: v })} label="Check after edits" />
      </Row>
      <Row
        title="Hooks"
        hint="Commands that run before or after the agent's tool calls, or when it ends a turn: format with a tool of your own, block a command (exit code 2), run the tests before it says it's done. They run in the sandbox. A project's own hooks (.neuralgtr/hooks.json) run only after you approve them."
      >
        <Switch checked={s.hooks} onChange={(v) => set({ hooks: v })} label="Hooks" />
      </Row>
      {s.hooks && (
        <Row title="Your hooks" hint="Used in every project, saved to ~/.neuralgtr/hooks.json. A hook gets the call as JSON on stdin, and $NEURALGTR_TOOL and $NEURALGTR_FILE." stack>
          <HooksEditor />
        </Row>
      )}
      <Row
        title="MCP servers"
        hint="Tools from Model Context Protocol servers: a database, an issue tracker, a browser. Local servers run in the sandbox with network access; tools that act (not only read) are asked about unless you chose full auto. A project's own servers (.neuralgtr/mcp.json or .mcp.json) start only after you approve them."
      >
        <Switch checked={s.mcp} onChange={(v) => set({ mcp: v })} label="MCP servers" />
      </Row>
      {s.mcp && (
        <Row title="Your MCP servers" hint="Used in every project. Same shape as a .mcp.json: a program to run, or a URL." stack>
          <McpEditor />
        </Row>
      )}
      <PluginsSettings />
      <BrowserExtensionSettings />
      <PhonesSettings />
      <Row title="Reset Code settings" hint="Put every setting on this page back to its default. Sessions, projects and skills are kept.">
        <button type="button" onClick={resetCodeSettings} className={secondaryBtn}>
          Reset
        </button>
      </Row>
    </>
  );
}

function StepsInput({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Math.round(Number(draft));
    if (draft.trim() && Number.isFinite(n)) onChange(n);
    setDraft(null);
  };
  return (
    <input
      type="number"
      min={STEP_LIMITS.min}
      max={STEP_LIMITS.max}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      aria-label={label}
      className={`${input} sm:w-28`}
    />
  );
}

/** A list of names typed with commas between them, kept as the list when the field loses focus. */
function NamesInput({ value, onChange, label, placeholder }: { value: string[]; onChange: (names: string[]) => void; label: string; placeholder: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    onChange(draft.split(",").map((n) => n.trim()).filter(Boolean));
    setDraft(null);
  };
  return (
    <input
      type="text"
      value={draft ?? value.join(", ")}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
      aria-label={label}
      className={`${input} sm:w-56`}
    />
  );
}

/** A usage cap: empty or 0 is no cap. */
function CapInput({ value, onChange, label, placeholder, step = 1000 }: { value: number; onChange: (n: number) => void; label: string; placeholder: string; step?: number }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const n = Number(draft);
    onChange(draft.trim() && Number.isFinite(n) && n > 0 ? n : 0);
    setDraft(null);
  };
  return (
    <label className="flex flex-col gap-1 text-xs text-muted">
      {label}
      <input
        type="number"
        min={0}
        step={step}
        value={draft ?? (value || "")}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        aria-label={label}
        className={input}
      />
    </label>
  );
}
