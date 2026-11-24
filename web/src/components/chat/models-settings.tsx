"use client";

import { useEffect, useRef, useState } from "react";

import type { ModelInfo } from "@/lib/api-client";
import { downloadFile } from "@/lib/chat-export";
import { deviceConnections, setDeviceConnections } from "@/lib/device-providers";
import { EFFORT_LEVELS, parseExtra, type ModelOptions } from "@/lib/model-options";
import { deleteAccountConnection, listAccountConnections, saveAccountConnection, testConnection, type TestResult } from "@/lib/provider-api";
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
} from "@/lib/providers";
import { exportConfig, parseConfig } from "@/lib/workspace-config";
import type { ChatSettings } from "@/types/chat";

import { input, Row, secondaryBtn, Switch } from "./settings-controls";

/**
 * Settings → Models (docs/providers.md): the user's own providers (API keys for OpenAI, Anthropic,
 * OpenRouter or any OpenAI-compatible server), the helper model, each model's own options, and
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

  const listItem = (c: AccountConnection | DeviceConnection, where: "account" | "device") => (
    <li key={c.id} className="flex items-center gap-3 rounded-lg border border-border px-3.5 py-2.5">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{c.label}</span>
        <span className="truncate text-xs text-muted">
          {PROVIDERS[c.kind].label} · {new URL(c.baseUrl).host} · {where === "account" ? "kept in your account" : "kept on this device"}
          {"keyHint" in c && c.keyHint ? ` · key …${c.keyHint}` : ""}
          {c.models.length ? ` · ${c.models.length} model${c.models.length === 1 ? "" : "s"}` : ""}
        </span>
      </span>
      <button type="button" onClick={() => edit(c, where)} className="rounded-full px-3 py-1.5 text-sm hover:bg-hover">
        Edit
      </button>
      <button type="button" onClick={() => void remove(c.id, where)} className="rounded-full px-3 py-1.5 text-sm text-danger hover:bg-hover">
        Remove
      </button>
    </li>
  );

  return (
    <>
      <Row
        title="Your providers"
        hint={
          <>
            Use your own API key with OpenAI, Anthropic, OpenRouter or any OpenAI-compatible server (vLLM, Ollama, LM Studio, a gateway). Chats with
            those models go to that provider under its own data policy, not to NeuralGTR&apos;s servers. GTR stays the default.
          </>
        }
        stack
      >
        {count > 0 && (
          <ul className="flex flex-col gap-2">
            {account.map((c) => listItem(c, "account"))}
            {device.map((c) => listItem(c, "device"))}
          </ul>
        )}
        {error && !draft && <p className="text-sm text-danger">{error}</p>}
        {!draft && count < MAX_CONNECTIONS && (
          <div className="flex flex-wrap gap-2">
            {PROVIDER_KINDS.map((k) => (
              <button key={k} type="button" onClick={() => setDraft(blank(k, signedIn))} className={secondaryBtn}>
                + {k === "custom" ? "Custom server" : PROVIDERS[k].label}
              </button>
            ))}
          </div>
        )}
        {draft && (
          <div className="flex flex-col gap-3 rounded-xl border border-border p-4">
            <p className="text-sm font-medium">
              {draft.was ? "Edit" : "Add"} {PROVIDERS[draft.kind].label}
              {PROVIDERS[draft.kind].keysUrl && (
                <>
                  {" · "}
                  <a href={PROVIDERS[draft.kind].keysUrl} target="_blank" rel="noreferrer noopener" className="font-normal text-accent-ink underline">
                    get a key
                  </a>
                </>
              )}
            </p>
            <input value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder={`Name (${PROVIDERS[draft.kind].label})`} aria-label="Name" className={input} />
            {PROVIDERS[draft.kind].editableUrl && (
              <input
                value={draft.baseUrl}
                onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
                placeholder="https://your-server.example/v1"
                aria-label="Server address"
                className={input}
              />
            )}
            <input
              type="password"
              autoComplete="off"
              value={draft.key}
              onChange={(e) => setDraft({ ...draft, key: e.target.value })}
              placeholder={draft.was ? `Saved${draft.keyHint ? ` (…${draft.keyHint})` : ""}: leave empty to keep it` : PROVIDERS[draft.kind].keyOptional ? "API key (optional)" : "API key"}
              aria-label="API key"
              className={input}
            />
            <input
              value={draft.models}
              onChange={(e) => setDraft({ ...draft, models: e.target.value })}
              placeholder="Model ids, comma-separated: type any, even unlisted ones (empty: all it lists)"
              aria-label="Model ids"
              className={input}
            />
            <textarea
              value={draft.headers}
              onChange={(e) => setDraft({ ...draft, headers: e.target.value })}
              rows={2}
              placeholder={
                draft.headerNames?.length
                  ? `Saved headers: ${draft.headerNames.join(", ")}. Leave empty to keep them.`
                  : "Extra headers, one per line (optional), e.g. OpenAI-Organization: org-123"
              }
              aria-label="Extra headers"
              className={`${input} resize-y font-mono text-xs`}
            />
            {signedIn && (
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>
                  Keep in my account
                  <span className="block text-xs text-muted">
                    {draft.where === "account"
                      ? "Encrypted on the server and usable on every device you sign in on. The key is never shown again."
                      : "Only in this browser; sent with each request and never stored on the server."}
                  </span>
                </span>
                <Switch checked={draft.where === "account"} onChange={(v) => setDraft({ ...draft, where: v ? "account" : "device" })} label="Keep in my account" />
              </label>
            )}
            {!signedIn && <p className="text-xs text-muted">Kept only in this browser and sent with each request; the server never stores it.</p>}
            {test && (
              <p className={`text-sm ${test.ok ? "text-muted" : "text-danger"}`}>
                {test.ok ? `Connected: ${test.models.length} model${test.models.length === 1 ? "" : "s"}${test.models.length ? ` (${test.models.slice(0, 5).join(", ")}${test.models.length > 5 ? ", …" : ""})` : ""}.` : test.error}
              </p>
            )}
            {error && <p className="text-sm text-danger">{error}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => (setDraft(null), setTest(null), setError(null))} className="rounded-full px-4 py-2 text-sm text-muted hover:bg-hover">
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={() => void runTest()} className={secondaryBtn}>
                Test
              </button>
              <button type="button" disabled={busy} onClick={() => void save()} className="rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background disabled:opacity-50">
                Save
              </button>
            </div>
          </div>
        )}
      </Row>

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
            <select value={opts.reasoningEffort ?? ""} onChange={(e) => setOpt({ reasoningEffort: e.target.value || undefined })} aria-label="Reasoning effort" className={input}>
              <option value="">Reasoning effort: provider default</option>
              {EFFORT_LEVELS.map((l) => (
                <option key={l} value={l}>
                  Reasoning effort: {l}
                </option>
              ))}
            </select>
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
