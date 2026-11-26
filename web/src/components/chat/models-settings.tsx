"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { AlertIcon, ChevronDownIcon, EditIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { hasProviderLogo, ProviderLogo } from "@/components/ui/provider-logos";

import type { ModelInfo } from "@/lib/chat/api-client";
import { downloadFile } from "@/lib/chat/chat-export";
import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import { deviceConnections, setDeviceConnections } from "@/lib/models/device-providers";
import { effortChoices, parseExtra, type ModelOptions } from "@/lib/models/model-options";
import { deleteAccountConnection, listAccountConnections, saveAccountConnection, testConnection, type TestResult } from "@/lib/models/provider-api";
import {
  ConnectionError,
  isExternalModel,
  MAX_CONNECTIONS,
  modelName,
  normalizeConnection,
  PROVIDER_KINDS,
  PROVIDERS,
  type AccountConnection,
  type DeviceConnection,
  type ProviderKind,
} from "@/lib/models/providers";
import { exportConfig, parseConfig } from "@/lib/models/workspace-config";
import { parseLimit } from "@/lib/chat/chat-usage";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { providerRefusal } from "@/lib/managed-policy";
import type { ChatSettings, SpendLimits } from "@/types/chat";

import { LocalModelsSettings } from "./local-models-settings";
import { input, Row, secondaryBtn, Switch } from "./settings-controls";

/**
 * Settings → Models (docs/product/providers.md): the user's own providers (API keys for OpenAI, Anthropic,
 * DeepSeek, Gemini, xAI, Mistral, the open-model hosts, OpenRouter or any OpenAI-compatible server), the helper model, each model's own options, and
 * the whole setup as one JSON file.
 */

interface ModelsSettingsProps {
  settings: ChatSettings;
  onChange: (settings: ChatSettings) => void;
  models: ModelInfo[];
  /** Signed in with accounts on: connections can be kept in the account. */
  signedIn: boolean;
  /** Reloads the model list after a connection changes. */
  onModelsChanged: () => void;
}

interface Draft {
  id?: string;
  kind: ProviderKind;
  label: string;
  baseUrl: string;
  key: string;
  models: string;
  headers: string;
  where: "account" | "device";
  /** Where the connection being edited is kept now (moving it removes it there). */
  was?: "account" | "device";
  keyHint?: string;
  headerNames?: string[];
}

const blank = (kind: ProviderKind, signedIn: boolean): Draft => ({
  kind,
  label: "",
  baseUrl: PROVIDERS[kind].baseUrl,
  key: "",
  models: "",
  headers: "",
  where: signedIn ? "account" : "device",
});

const headerText = (h: Record<string, string> | undefined) =>
  Object.entries(h ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");

export function ModelsSettings({ settings, onChange, models, signedIn, onModelsChanged }: ModelsSettingsProps) {
  const [account, setAccount] = useState<AccountConnection[]>([]);
  // A team's managed policy (desktop app): kinds it doesn't allow aren't offered, and connections it refuses say so.
  const { policy } = useManagedPolicy();
  // Settings is mounted only while open, in the browser: storage can be read right away.
  const [device, setDevice] = useState<DeviceConnection[]>(() => deviceConnections());
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [optionsFor, setOptionsFor] = useState("");
  const [includeKeys, setIncludeKeys] = useState(false);
  const [configMsg, setConfigMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (signedIn) listAccountConnections().then(setAccount, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [signedIn]);

  const desktop = useDesktopBridge();
  // Local models add and remove their own connections (lib/models/local-models.ts): show the new list.
  const onLocalChanged = useCallback(() => {
    setDevice(deviceConnections());
    onModelsChanged();
  }, [onModelsChanged]);

  const count = account.length + device.length;
  const saveDevice = (list: DeviceConnection[]) => {
    setDeviceConnections(list);
    setDevice(list);
  };

  const save = async () => {
    if (!draft) return;
    setError(null);
    setBusy(true);
    try {
      const fields = { id: draft.id, kind: draft.kind, label: draft.label, baseUrl: draft.baseUrl, key: draft.key, models: draft.models };
      const editing = draft.was === draft.where;
      if (draft.where === "device") {
        const c = normalizeConnection({ ...fields, headers: draft.headers }, { requireKey: !PROVIDERS[draft.kind].keyOptional && !editing });
        const old = device.find((d) => d.id === c.id);
        // An edit without retyping the key keeps the saved one.
        const next: DeviceConnection = { ...c, key: c.key || old?.key || "" };
        saveDevice(old ? device.map((d) => (d.id === c.id ? next : d)) : [...device, next]);
        if (draft.was === "account" && draft.id) {
          await deleteAccountConnection(draft.id);
          setAccount((l) => l.filter((a) => a.id !== draft.id));
        }
      } else {
        const keepHeaders = editing && !draft.headers.trim();
        const saved = await saveAccountConnection({ ...fields, headers: draft.headers, keepHeaders });
        setAccount((l) => (l.some((a) => a.id === saved.id) ? l.map((a) => (a.id === saved.id ? saved : a)) : [...l, saved]));
        if (draft.was === "device") saveDevice(device.filter((d) => d.id !== saved.id));
      }
      setDraft(null);
      setTest(null);
      onModelsChanged();
    } catch (e) {
      setError(e instanceof ConnectionError || e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string, where: "account" | "device") => {
    setError(null);
    try {
      if (where === "account") {
        await deleteAccountConnection(id);
        setAccount((l) => l.filter((a) => a.id !== id));
      } else saveDevice(device.filter((d) => d.id !== id));
      // Options and the helper choice of its models go with it.
      const prefix = `ext:${id}:`;
      const modelOptions = Object.fromEntries(Object.entries(settings.modelOptions).filter(([m]) => !m.startsWith(prefix)));
      onChange({
        ...settings,
        modelOptions,
        helperModel: settings.helperModel.startsWith(prefix) ? "" : settings.helperModel,
      });
      onModelsChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const runTest = async () => {
    if (!draft) return;
    setTest(null);
    setBusy(true);
    const old = draft.was === "device" ? device.find((d) => d.id === draft.id) : undefined;
    setTest(
      await testConnection({
        connection: {
          id: draft.id,
          kind: draft.kind,
          label: draft.label,
          baseUrl: draft.baseUrl,
          key: draft.key || old?.key || "",
          headers: draft.headers || headerText(old?.headers),
        },
      }),
    );
    setBusy(false);
  };

  const edit = (c: AccountConnection | DeviceConnection, where: "account" | "device") =>
    setDraft({
      id: c.id,
      kind: c.kind,
      label: c.label,
      baseUrl: c.baseUrl,
      key: "",
      models: c.models.join(", "),
      headers: where === "device" ? headerText((c as DeviceConnection).headers) : "",
      where,
      was: where,
      keyHint: "keyHint" in c ? c.keyHint : undefined,
      headerNames: "headerNames" in c ? c.headerNames : undefined,
    });

  // Per-model options.
  const opts: ModelOptions = settings.modelOptions[optionsFor] ?? {};
  const setOpt = (patch: Partial<ModelOptions>) => {
    const next = { ...opts, ...patch };
    for (const k of Object.keys(next) as (keyof ModelOptions)[]) if (next[k] === undefined || next[k] === "") delete next[k];
    const modelOptions = { ...settings.modelOptions };
    if (Object.keys(next).length) modelOptions[optionsFor] = next;
    else delete modelOptions[optionsFor];
    onChange({ ...settings, modelOptions });
  };
  const extraCheck = parseExtra(opts.extra);
  const num = (v: string) => (v.trim() === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));
  const label = (m: ModelInfo) => `${settings.modelOptions[m.id]?.alias ?? modelName(m.id)}${m.provider ? ` (${m.provider.label})` : ""}`;

  const importConfig = async (file: File) => {
    try {
      const parsed = parseConfig(await file.text());
      const known = new Set([...account, ...device].map((c) => c.id));
      const fresh = parsed.providers.filter((p) => !known.has(p.id));
      const room = Math.max(0, MAX_CONNECTIONS - count);
      // Imported providers land on this device; move them to the account from their Edit button.
      saveDevice([...device, ...fresh.slice(0, room)]);
      onChange({
        ...settings,
        modelOptions: { ...settings.modelOptions, ...parsed.modelOptions },
        helperModel: parsed.helperModel ?? settings.helperModel,
      });
      onModelsChanged();
      const noKey = fresh.filter((p) => !p.key && !PROVIDERS[p.kind].keyOptional).length;
      setConfigMsg({
        ok: true,
        text: [
          `Imported ${Math.min(fresh.length, room)} provider${fresh.length === 1 ? "" : "s"} and ${Object.keys(parsed.modelOptions).length} model setting${Object.keys(parsed.modelOptions).length === 1 ? "" : "s"}.`,
          noKey ? `${noKey} need${noKey === 1 ? "s" : ""} a key: edit to add it.` : "",
          ...parsed.skipped,
        ]
          .filter(Boolean)
          .join(" "),
      });
    } catch (e) {
      setConfigMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  const avatar = (kind: ProviderKind, text: string) => (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-border text-sm font-semibold text-muted" aria-hidden>
      {hasProviderLogo(kind) ? (
        <ProviderLogo kind={kind} size={18} className="text-foreground" />
      ) : kind === "custom" ? (
        "</>"
      ) : (
        text.replace(/[^a-z0-9]/gi, "").charAt(0).toUpperCase()
      )}
    </span>
  );
  const iconBtn = "flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground";

  const listItem = (c: AccountConnection | DeviceConnection, where: "account" | "device") => (
    <li key={c.id} className="flex items-center gap-3 rounded-2xl border border-border px-3.5 py-3">
      {avatar(c.kind, c.label)}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{c.label}</span>
          <span className="shrink-0 rounded-full bg-surface px-2 py-px text-[11px] text-muted">{where === "account" ? "Account" : "This device"}</span>
        </span>
        {providerRefusal(policy, c) && <span className="text-xs text-danger">{providerRefusal(policy, c)} It isn&apos;t used.</span>}
        <span className="truncate text-xs text-muted">
          {c.kind === "custom" ? new URL(c.baseUrl).host : PROVIDERS[c.kind].label}
          {"keyHint" in c && c.keyHint ? ` · key …${c.keyHint}` : ""}
          {c.models.length ? ` · ${c.models.length} model${c.models.length === 1 ? "" : "s"}` : " · every model it lists"}
        </span>
      </span>
      <button type="button" onClick={() => edit(c, where)} aria-label={`Edit ${c.label}`} title="Edit" className={iconBtn}>
        <EditIcon size={15} />
      </button>
      <button type="button" onClick={() => void remove(c.id, where)} aria-label={`Remove ${c.label}`} title="Remove" className={`${iconBtn} hover:text-danger`}>
        <TrashIcon size={15} />
      </button>
    </li>
  );

  const field = (label: string, control: ReactNode, hint?: ReactNode) => (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted">{label}</span>
      {control}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );

  return (
    <>
      {desktop && <LocalModelsSettings onChanged={onLocalChanged} />}
      <div className="flex flex-col gap-4 border-b border-border py-5">
        <div>
          <p className="text-[15px] font-medium">Your own models</p>
          <p className="mt-1 text-sm leading-5 text-muted">
            Use your own API key, and every app feature works with that provider&apos;s models. GTR stays the default.
          </p>
        </div>
        <p className="flex gap-2.5 rounded-2xl bg-surface px-4 py-3 text-sm leading-5 text-muted">
          <AlertIcon size={16} className="mt-0.5 shrink-0 text-foreground" />
          <span>
            Chats with your own models go straight to that company with your key, under its data policy. NeuralGTR doesn&apos;t control what it
            sees, keeps or does.
          </span>
        </p>
        {count > 0 && (
          <ul className="flex flex-col gap-2">
            {account.map((c) => listItem(c, "account"))}
            {device.map((c) => listItem(c, "device"))}
          </ul>
        )}
        {error && !draft && <p className="text-sm text-danger">{error}</p>}
        {!draft && count < MAX_CONNECTIONS && (
          <div>
            <p className="label mb-2 text-[11px] text-muted">{count ? "Add another" : "Connect a provider"}</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {PROVIDER_KINDS.filter((k) => !policy?.providers.allow || policy.providers.allow.includes(k)).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setDraft(blank(k, signedIn))}
                  className="group flex items-center gap-3 rounded-2xl border border-border px-3.5 py-3 text-left transition-colors hover:bg-hover"
                >
                  {avatar(k, PROVIDERS[k].label)}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium">{k === "custom" ? "Custom server" : PROVIDERS[k].label}</span>
                    <span className="truncate text-xs text-muted">{PROVIDERS[k].blurb}</span>
                  </span>
                  <PlusIcon size={16} className="shrink-0 text-muted transition-colors group-hover:text-foreground" />
                </button>
              ))}
            </div>
          </div>
        )}
        {draft && (
          <div className="animate-fade-up flex flex-col gap-4 rounded-2xl border border-border p-4 sm:p-5">
            <div className="flex items-center gap-3">
              {avatar(draft.kind, PROVIDERS[draft.kind].label)}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">
                  {draft.was ? "Edit" : "Connect"} {draft.kind === "custom" ? "a custom server" : PROVIDERS[draft.kind].label}
                </p>
                {PROVIDERS[draft.kind].keysUrl && (
                  <a href={PROVIDERS[draft.kind].keysUrl} target="_blank" rel="noreferrer noopener" className="text-xs text-muted underline hover:text-foreground">
                    Get an API key
                  </a>
                )}
              </div>
            </div>
            {PROVIDERS[draft.kind].editableUrl &&
              field(
                "Server address",
                <input value={draft.baseUrl} onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })} placeholder="https://your-server.example/v1" className={input} />,
              )}
            {field(
              "API key",
              <input
                type="password"
                autoComplete="off"
                value={draft.key}
                onChange={(e) => setDraft({ ...draft, key: e.target.value })}
                placeholder={draft.was ? `Saved${draft.keyHint ? ` (…${draft.keyHint})` : ""}: leave empty to keep it` : PROVIDERS[draft.kind].keyOptional ? "Optional" : "Paste your key"}
                className={input}
              />,
            )}
            {field("Name", <input value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder={PROVIDERS[draft.kind].label} className={input} />)}
            <details className="group rounded-xl border border-border px-3.5 py-2.5 open:pb-3.5">
              <summary className="flex cursor-pointer list-none items-center justify-between text-sm text-muted select-none hover:text-foreground">
                Advanced
                <ChevronDownIcon size={14} className="transition-transform group-open:rotate-180" />
              </summary>
              <div className="mt-3 flex flex-col gap-3">
                {field(
                  "Models to show",
                  <input value={draft.models} onChange={(e) => setDraft({ ...draft, models: e.target.value })} placeholder="Every model it lists" className={input} />,
                  "Comma-separated ids. Any id works, even unlisted ones.",
                )}
                {field(
                  "Extra headers",
                  <textarea
                    value={draft.headers}
                    onChange={(e) => setDraft({ ...draft, headers: e.target.value })}
                    rows={2}
                    placeholder={draft.headerNames?.length ? `Saved: ${draft.headerNames.join(", ")}. Leave empty to keep them.` : "OpenAI-Organization: org-123"}
                    className={`${input} resize-y font-mono text-xs`}
                  />,
                  "One per line, optional.",
                )}
              </div>
            </details>
            {signedIn ? (
              <div className="flex items-center justify-between gap-3 text-sm">
                <span>
                  Keep in my account
                  <span className="block text-xs text-muted">
                    {draft.where === "account"
                      ? "Encrypted on the server, on every device you sign in on. The key is never shown again."
                      : "Only in this browser, sent with each request, never stored on the server."}
                  </span>
                </span>
                <Switch checked={draft.where === "account"} onChange={(v) => setDraft({ ...draft, where: v ? "account" : "device" })} label="Keep in my account" />
              </div>
            ) : (
              <p className="text-xs text-muted">Kept only in this browser and sent with each request; the server never stores it.</p>
            )}
            {test && (
              <p className={`rounded-xl px-3 py-2 text-sm ${test.ok ? "bg-surface text-foreground" : "bg-surface text-danger"}`}>
                {test.ok
                  ? `Connected · ${test.models.length} model${test.models.length === 1 ? "" : "s"}${test.models.length ? ` (${test.models.slice(0, 4).join(", ")}${test.models.length > 4 ? ", …" : ""})` : ""}`
                  : test.error}
              </p>
            )}
            {error && <p className="text-sm text-danger">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => (setDraft(null), setTest(null), setError(null))} className="rounded-full px-4 py-2 text-sm text-muted hover:bg-hover">
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={() => void runTest()} className={secondaryBtn}>
                Test connection
              </button>
              <button type="button" disabled={busy} onClick={() => void save()} className="rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background transition-opacity hover:opacity-85 disabled:opacity-50">
                Save
              </button>
            </div>
          </div>
        )}
      </div>

      <SpendLimitsRow limits={settings.spendLimits} onChange={(spendLimits) => onChange({ ...settings, spendLimits })} />

      <Row title="Helper model" hint="Names chats, updates memory and summarizes long chats. Pick a small, cheap one, or let each chat's own model do it.">
        <select value={settings.helperModel} onChange={(e) => onChange({ ...settings, helperModel: e.target.value })} aria-label="Helper model" className={`${input} sm:w-64`}>
          <option value="">The chat&apos;s own model</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {label(m)}
            </option>
          ))}
        </select>
      </Row>

      <Row title="Model options" hint="Settings for one model, on top of Responses: its own name, sampling, reply length, reasoning effort and instructions." stack>
        <select value={optionsFor} onChange={(e) => setOptionsFor(e.target.value)} aria-label="Model to set up" className={input}>
          <option value="">Choose a model…</option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {label(m)}
              {settings.modelOptions[m.id] ? " ✓" : ""}
            </option>
          ))}
        </select>
        {optionsFor && (
          <div key={optionsFor} className="grid gap-3 sm:grid-cols-2">
            <input value={opts.alias ?? ""} onChange={(e) => setOpt({ alias: e.target.value || undefined })} placeholder="Display name" aria-label="Display name" className={input} />
            {/* Only the levels this model takes; a model without an effort setting gets no list. */}
            {effortChoices(optionsFor).length > 0 && (
              <select value={opts.reasoningEffort ?? ""} onChange={(e) => setOpt({ reasoningEffort: e.target.value || undefined })} aria-label="Reasoning effort" className={input}>
                <option value="">Reasoning effort: {isExternalModel(optionsFor) ? "provider" : "model"} default</option>
                {effortChoices(optionsFor).map((l) => (
                  <option key={l} value={l}>
                    Reasoning effort: {l}
                  </option>
                ))}
              </select>
            )}
            <input type="number" step={0.1} min={0} max={2} defaultValue={opts.temperature ?? ""} onBlur={(e) => setOpt({ temperature: num(e.target.value) })} placeholder={`Temperature (${settings.temperature})`} aria-label="Temperature" className={input} />
            <input type="number" step={0.05} min={0} max={1} defaultValue={opts.topP ?? ""} onBlur={(e) => setOpt({ topP: num(e.target.value) })} placeholder="Top-p (default)" aria-label="Top-p" className={input} />
            <input type="number" min={16} max={128000} defaultValue={opts.maxTokens ?? ""} onBlur={(e) => setOpt({ maxTokens: num(e.target.value) })} placeholder={`Max reply tokens (${settings.maxTokens})`} aria-label="Max reply tokens" className={input} />
            <textarea value={opts.systemPrompt ?? ""} onChange={(e) => setOpt({ systemPrompt: e.target.value || undefined })} rows={3} placeholder="Instructions for this model only" aria-label="Instructions for this model" className={`${input} resize-y sm:col-span-2`} />
            {isExternalModel(optionsFor) && (
              <div className="sm:col-span-2">
                <textarea
                  value={opts.extra ?? ""}
                  onChange={(e) => setOpt({ extra: e.target.value || undefined })}
                  rows={3}
                  placeholder={'Raw request fields, JSON, sent as they are: {"seed": 7, "service_tier": "flex"}'}
                  aria-label="Raw request fields"
                  className={`${input} resize-y font-mono text-xs`}
                />
                {typeof extraCheck === "string" && <p className="mt-1 text-xs text-danger">{extraCheck}</p>}
              </div>
            )}
            <div className="sm:col-span-2">
              <button type="button" onClick={() => setOpt({ alias: undefined, reasoningEffort: undefined, temperature: undefined, topP: undefined, maxTokens: undefined, systemPrompt: undefined, extra: undefined })} className={secondaryBtn}>
                Clear this model&apos;s options
              </button>
            </div>
          </div>
        )}
      </Row>

      <Row title="Model setup file" hint="Your providers, helper model and model options as one JSON file, to move them to another browser or share a setup. Keys are left out unless you include them.">
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={includeKeys} onChange={setIncludeKeys} label="Include keys" /> Include this device&apos;s keys
        </label>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() =>
              downloadFile(
                "neuralgtr-models.json",
                exportConfig([...account, ...device], settings, includeKeys),
                "application/json",
              )
            }
            className={secondaryBtn}
          >
            Export
          </button>
          <button type="button" onClick={() => fileInput.current?.click()} className={secondaryBtn}>
            Import
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void importConfig(f);
              e.target.value = "";
            }}
          />
        </div>
        {configMsg && <p className={`text-sm ${configMsg.ok ? "text-muted" : "text-danger"}`}>{configMsg.text}</p>}
      </Row>
    </>
  );
}

/**
 * Dollar limits on what your own keys spend, per chat and per day (docs/product/web.md#spending-limits). Typed
 * freely and read when the field loses focus; empty or 0 is no limit.
 */
function SpendLimitsRow({ limits, onChange }: { limits: SpendLimits | undefined; onChange: (l: SpendLimits | undefined) => void }) {
  const [draft, setDraft] = useState<{ chat?: string; day?: string }>({});
  const commit = (key: "chat" | "day") => {
    const text = draft[key];
    if (text === undefined) return;
    const next = { ...limits, [key]: parseLimit(text) };
    onChange(next.chat || next.day ? next : undefined);
    setDraft((d) => ({ ...d, [key]: undefined }));
  };
  const field = (key: "chat" | "day", label: string) => (
    <label className="flex items-center gap-2 text-sm text-muted">
      <span className="w-16 sm:w-auto">{label}</span>
      <span className="relative">
        <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2">$</span>
        <input
          type="text"
          inputMode="decimal"
          placeholder="No limit"
          value={draft[key] ?? (limits?.[key] ? String(limits[key]) : "")}
          onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
          onBlur={() => commit(key)}
          onKeyDown={(e) => e.key === "Enter" && commit(key)}
          aria-label={`Spending limit ${label.toLowerCase()}`}
          className={`${input} w-32 pl-6 text-foreground`}
        />
      </span>
    </label>
  );
  return (
    <Row
      title="Spending limits"
      hint="For your own keys, at the provider's list price. Once a limit is reached, replies on a priced model aren't sent until you raise it, start a new chat or the day ends. NeuralGTR's own models aren't counted."
    >
      {field("chat", "Per chat")}
      {field("day", "Per day")}
    </Row>
  );
}
