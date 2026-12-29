"use client";

import { useTranslations } from "next-intl";
import { useState, useSyncExternalStore } from "react";

import { DEFAULT_CODE_SETTINGS, STEP_LIMITS, codeSettings, onCodeSettings, resetCodeSettings, setCodeSettings, type CodeSettings } from "@/lib/agent/code-settings";
import { TREE_LIMIT_RANGE } from "@/lib/agent/subagent-tree";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { allowedMode, modesFor } from "@/lib/managed-policy";
import { RulesEditor } from "@/components/code/rules-editor";
import { askToNotify, canNotify } from "@/lib/agent/attention-client";
import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import { useModeText } from "@/hooks/use-mode-text";

import { BrowserExtensionSettings } from "./browser-extension-settings";
import { HooksEditor } from "./hooks-settings";
import { McpAppsSwitch, McpEditor } from "./mcp-settings";
import { PhonesSettings } from "./phones-settings";
import { PluginsSettings } from "./plugins-settings";
import { Row, Switch, input, secondaryBtn } from "./settings-controls";

const key = () => JSON.stringify(codeSettings());

/**
 * Settings → Code (docs/product/code.md#settings): defaults for new sessions and how the agent works.
 * The sandbox, project paths and the computer-access question are fixed in the desktop app and aren't here.
 */
export function CodeSettingsSection() {
  const t = useTranslations("settings.code");
  const modeText = useModeText();
  const { policy } = useManagedPolicy();
  const s = JSON.parse(useSyncExternalStore(onCodeSettings, key, () => JSON.stringify(DEFAULT_CODE_SETTINGS))) as CodeSettings;
  const desktop = useDesktopBridge();
  const [instructions, setInstructions] = useState<string | null>(null);
  const set = (change: Partial<CodeSettings>) => setCodeSettings(change);

  return (
    <>
      <Row title={t("permissionsForNewSessions")} hint={t("howMuchTheAgent")}>
        <select
          value={allowedMode(policy, s.defaultMode)}
          onChange={(e) => set({ defaultMode: e.target.value as CodeSettings["defaultMode"] })}
          aria-label={t("permissionsForNewSessions")}
          className="max-w-56 rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted"
        >
          {modesFor(policy).map((m) => (
            <option key={m.id} value={m.id}>
              {modeText[m.id].label}
            </option>
          ))}
        </select>
      </Row>
      <Row
        title={t("computerAccessInNew")}
        hint={t("terminalCommandsAndFiles")}
      >
        <Switch checked={s.computer} onChange={(v) => set({ computer: v })} label={t("computerAccessInNew")} />
      </Row>
      <Row title={t("instructionsForEveryProject")} hint={t("yourOwnRulesSent")} stack>
        <textarea
          value={instructions ?? s.instructions}
          onChange={(e) => setInstructions(e.target.value)}
          onBlur={() => {
            if (instructions !== null) set({ instructions });
            setInstructions(null);
          }}
          rows={5}
          placeholder={t("eGWriteCommit")}
          aria-label={t("instructionsForEveryProject")}
          className={`${input} resize-y`}
        />
      </Row>
      <Row title={t("stepsPerMessage")} hint={t("modelCallsTheAgent", { min: STEP_LIMITS.min, max: STEP_LIMITS.max })}>
        <StepsInput value={s.maxSteps} onChange={(n) => set({ maxSteps: n })} label={t("stepsPerMessage")} />
      </Row>
      <Row
        title={t("usageLimits")}
        hint={t("capsOnWhatThe")}
        stack
      >
        <div className="grid gap-2 sm:grid-cols-3">
          <CapInput value={s.limits.turnTokens} onChange={(n) => set({ limits: { ...s.limits, turnTokens: n } })} label={t("tokensPerTurn")} placeholder={t("eG500000")} />
          <CapInput value={s.limits.sessionTokens} onChange={(n) => set({ limits: { ...s.limits, sessionTokens: n } })} label={t("tokensPerSession")} placeholder={t("eG5000000")} />
          <CapInput value={s.limits.sessionCost} onChange={(n) => set({ limits: { ...s.limits, sessionCost: n } })} label={t("dollarsPerSession")} placeholder={t("eG5")} step={0.5} />
        </div>
      </Row>
      <Row title={t("soundWhenCodeNeeds")} hint={t("aShortSoundWhen")}>
        <Switch checked={s.attention.sound} onChange={(v) => set({ attention: { ...s.attention, sound: v } })} label={t("soundWhenCodeNeeds")} />
      </Row>
      <Row
        title={t("notificationWhenCodeNeeds")}
        hint={
          desktop || canNotify()
            ? t("aSystemNotificationWhen")
            : t("aSystemNotificationWhen2")
        }
      >
        <Switch
          checked={s.attention.notify}
          onChange={(v) => {
            set({ attention: { ...s.attention, notify: v } });
            // A web page needs the browser's permission, asked from this click; the desktop app shows its own.
            if (v && !desktop) void askToNotify();
          }}
          label={t("notificationWhenCodeNeeds")}
        />
      </Row>
      <Row
        title={t("permissionRules")}
        hint={t("yourOwnAllowAnd")}
        stack
      >
        <RulesEditor rules={s.rules} onChange={(rules) => set({ rules })} empty={t("noneAddOneE")} />
      </Row>
      <Row title={t("subagents")} hint={t("letTheAgentHand")}>
        <Switch checked={s.subagents} onChange={(v) => set({ subagents: v })} label={t("subagents")} />
      </Row>
      {s.subagents && (
        <Row title={t("stepsPerSubagent")} hint={t("howFarOneHelper", { min: STEP_LIMITS.min, max: STEP_LIMITS.max })}>
          <StepsInput value={s.subagentSteps} onChange={(n) => set({ subagentSteps: n })} label={t("stepsPerSubagent")} />
        </Row>
      )}
      {s.subagents && (
        <Row title={t("subagentLimits")} hint={t("subagentLimitsHint", { min: TREE_LIMIT_RANGE.depth.min, max: TREE_LIMIT_RANGE.depth.max })} stack>
          <div className="grid gap-2 sm:grid-cols-3">
            <CapInput value={s.subagentTree.depth} onChange={(depth) => set({ subagentTree: { ...s.subagentTree, depth } })} label={t("subagentLevels")} placeholder={String(DEFAULT_CODE_SETTINGS.subagentTree.depth)} />
            <CapInput value={s.subagentTree.total} onChange={(total) => set({ subagentTree: { ...s.subagentTree, total } })} label={t("subagentCount")} placeholder={String(DEFAULT_CODE_SETTINGS.subagentTree.total)} />
            <CapInput value={s.subagentTree.tokens} onChange={(tokens) => set({ subagentTree: { ...s.subagentTree, tokens } })} label={t("subagentTokens")} placeholder={t("eG5000000")} />
          </div>
        </Row>
      )}
      <Row
        title={t("sessionsThatWorkTogether")}
        hint={t("sessionsInAProject")}
      >
        <Switch checked={s.team} onChange={(v) => set({ team: v })} label={t("sessionsThatWorkTogether")} />
      </Row>
      <Row title={t("codeMode")} hint={t("letTheAgentWrite")}>
        <Switch checked={s.codeMode} onChange={(v) => set({ codeMode: v })} label={t("codeMode")} />
      </Row>
      {s.codeMode && (
        <Row
          title={t("mcpServersListedDirectly")}
          hint={t("inCodeModeMcp")}
        >
          <NamesInput value={s.mcpDirect} onChange={(names) => set({ mcpDirect: names })} label={t("mcpServersListedDirectly")} placeholder={t("githubDocs")} />
        </Row>
      )}
      <Row
        title={t("keepThePromptCache")}
        hint={t("whileASessionWaits")}
      >
        <Switch checked={s.cacheWarming} onChange={(v) => set({ cacheWarming: v })} label={t("keepThePromptCache")} />
      </Row>
      <Row title={t("webSearchInCode")} hint={t("webSearchAndFetch")}>
        <Switch checked={s.web} onChange={(v) => set({ web: v })} label={t("webSearchInCode")} />
      </Row>
      <Row title={t("agentBrowser")} hint={t("aBrowserTheAgent")}>
        <Switch checked={s.browser} onChange={(v) => set({ browser: v })} label={t("agentBrowser")} />
      </Row>
      <Row title={t("checkpoints")} hint={t("saveTheProjectBefore")}>
        <Switch checked={s.checkpoints} onChange={(v) => set({ checkpoints: v })} label={t("checkpoints")} />
      </Row>
      <Row title={t("subfolderInstructions")} hint={t("whenTheAgentWorks")}>
        <Switch checked={s.nestedInstructions} onChange={(v) => set({ nestedInstructions: v })} label={t("subfolderInstructions")} />
      </Row>
      <Row title={t("projectMap")} hint={t("projectMapHint")}>
        <Switch checked={s.projectMap} onChange={(v) => set({ projectMap: v })} label={t("projectMap")} />
      </Row>
      <Row
        title={t("formatAfterEdits")}
        hint={t("runTheProjectS")}
      >
        <Switch checked={s.format} onChange={(v) => set({ format: v })} label={t("formatAfterEdits")} />
      </Row>
      <Row
        title={t("checkAfterEdits")}
        hint={t("afterTheAgentWrites")}
      >
        <Switch checked={s.diagnostics} onChange={(v) => set({ diagnostics: v })} label={t("checkAfterEdits")} />
      </Row>
      <Row
        title={t("hooks")}
        hint={t("commandsThatRunBefore")}
      >
        <Switch checked={s.hooks} onChange={(v) => set({ hooks: v })} label={t("hooks")} />
      </Row>
      {s.hooks && (
        <Row title={t("yourHooks")} hint={t("usedInEveryProject")} stack>
          <HooksEditor />
        </Row>
      )}
      <Row
        title={t("mcpServers")}
        hint={t("toolsFromModelContext")}
      >
        <Switch checked={s.mcp} onChange={(v) => set({ mcp: v })} label={t("mcpServers")} />
      </Row>
      {s.mcp && (
        <Row title={t("yourMcpServers")} hint={t("usedInEveryProject2")} stack>
          <McpEditor />
        </Row>
      )}
      {s.mcp && <McpAppsSwitch />}
      <PluginsSettings />
      <BrowserExtensionSettings />
      <PhonesSettings />
      <Row title={t("resetCodeSettings")} hint={t("putEverySettingOn")}>
        <button type="button" onClick={resetCodeSettings} className={secondaryBtn}>
          {t("reset")}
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
