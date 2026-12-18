"use client";

import { useFormatter, useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import {
  AlertIcon,
  BookIcon,
  ChevronDownIcon,
  EditIcon,
  KeyIcon,
  MonitorIcon,
  PlusIcon,
  SlidersIcon,
  TrashIcon,
  UsersIcon,
} from "@/components/ui/icons";
import { BrandTile } from "@/components/ui/provider-logos";

import type { ModelInfo } from "@/lib/chat/api-client";
import { downloadFile } from "@/lib/chat/chat-export";
import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";

import { ChatGptPlanSettings } from "./chatgpt-plan-settings";
import {
  deviceConnections,
  setDeviceConnections,
} from "@/lib/models/device-providers";
import {
  effortChoices,
  parseExtra,
  type ModelOptions,
} from "@/lib/models/model-options";
import {
  deleteAccountConnection,
  listAccountConnections,
  saveAccountConnection,
  testConnection,
  type TestResult,
} from "@/lib/models/provider-api";
import {
  ConnectionError,
  isExternalModel,
  MAX_CONNECTIONS,
  normalizeConnection,
  PROVIDER_KINDS,
  PROVIDERS,
  type AccountConnection,
  type DeviceConnection,
  type ProviderKind,
} from "@/lib/models/providers";
import { modelTitle } from "@/lib/models/model-strengths";
import { exportConfig, parseConfig } from "@/lib/models/workspace-config";
import { parseLimit } from "@/lib/chat/chat-usage";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { providerRefusal } from "@/lib/managed-policy";
import type { ChatSettings, KnowledgeBase, SpendLimits } from "@/types/chat";

import { AnywhereComputers } from "./anywhere-computers";
import { SharedModelsSettings } from "./shared-models-settings";
import { LocalModelsSettings } from "./local-models-settings";
import { PresetsSettings } from "./presets-settings";
import {
  Group,
  input,
  Row,
  secondaryBtn,
  Switch,
  Tabs,
} from "./settings-controls";

/** Settings → Models' tabs: models on this computer (desktop app) or on the user's computers (a browser), the user's own providers, and how models are used. */
export type ModelsTab = "local" | "computers" | "providers" | "shared" | "presets" | "preferences";

/**
 * Settings → Models (docs/product/providers.md), in tabs: On this computer (desktop app), the user's own providers (API keys for OpenAI, Anthropic,
 * DeepSeek, Gemini, xAI, Mistral, the open-model hosts, OpenRouter or any OpenAI-compatible server), the helper model, each model's own options, and
 * the whole setup as one JSON file.
 */

interface ModelsSettingsProps {
  settings: ChatSettings;
  onChange: (settings: ChatSettings) => void;
  models: ModelInfo[];
  /** Signed in with accounts on: connections can be kept in the account. */
  signedIn: boolean;
  /** Connections can be shared with other accounts, and shares joined (docs/product/sharing.md#shared-models). */
  sharedModels?: boolean;
  /** Reloads the model list after a connection changes. */
  onModelsChanged: () => void;
  /** The tab to open on (default: On this computer in the desktop app, Providers elsewhere). */
  tab?: ModelsTab;
  /** Knowledge bases a preset can search. */
  bases?: KnowledgeBase[];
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

export function ModelsSettings({
  settings,
  onChange,
  models,
  signedIn,
  sharedModels = false,
  onModelsChanged,
  tab: firstTab,
  bases = [],
}: ModelsSettingsProps) {
  const t = useTranslations("settings.models");
  const desktop = useDesktopBridge();
  const [tab, setTab] = useState<ModelsTab>(
    firstTab && (firstTab !== "local" || desktop)
      ? firstTab
      : desktop
        ? "local"
        : "providers",
  );
  const format = useFormatter();
  const [account, setAccount] = useState<AccountConnection[]>([]);
  // A team's managed policy (desktop app): kinds it doesn't allow aren't offered, and connections it refuses say so.
  const { policy } = useManagedPolicy();
  // Settings is mounted only while open, in the browser: storage can be read right away.
  const [device, setDevice] = useState<DeviceConnection[]>(() =>
    deviceConnections(),
  );
  const [draft, setDraft] = useState<Draft | null>(null);
  const [providerQuery, setProviderQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState<TestResult | null>(null);
  const [optionsFor, setOptionsFor] = useState("");
  const [includeKeys, setIncludeKeys] = useState(false);
  const [configMsg, setConfigMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (signedIn)
      listAccountConnections().then(setAccount, (e: unknown) =>
        setError(e instanceof Error ? e.message : String(e)),
      );
  }, [signedIn]);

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
      const fields = {
        id: draft.id,
        kind: draft.kind,
        label: draft.label,
        baseUrl: draft.baseUrl,
        key: draft.key,
        models: draft.models,
      };
      const editing = draft.was === draft.where;
      if (draft.where === "device") {
        const c = normalizeConnection(
          { ...fields, headers: draft.headers },
          { requireKey: !PROVIDERS[draft.kind].keyOptional && !editing },
        );
        const old = device.find((d) => d.id === c.id);
        // An edit without retyping the key keeps the saved one.
        const next: DeviceConnection = { ...c, key: c.key || old?.key || "" };
        saveDevice(
          old
            ? device.map((d) => (d.id === c.id ? next : d))
            : [...device, next],
        );
        if (draft.was === "account" && draft.id) {
          await deleteAccountConnection(draft.id);
          setAccount((l) => l.filter((a) => a.id !== draft.id));
        }
      } else {
        const keepHeaders = editing && !draft.headers.trim();
        const saved = await saveAccountConnection({
          ...fields,
          headers: draft.headers,
          keepHeaders,
        });
        setAccount((l) =>
          l.some((a) => a.id === saved.id)
            ? l.map((a) => (a.id === saved.id ? saved : a))
            : [...l, saved],
        );
        if (draft.was === "device")
          saveDevice(device.filter((d) => d.id !== saved.id));
      }
      setDraft(null);
      setTest(null);
      onModelsChanged();
    } catch (e) {
      setError(
        e instanceof ConnectionError || e instanceof Error
          ? e.message
          : String(e),
      );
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
      const modelOptions = Object.fromEntries(
        Object.entries(settings.modelOptions).filter(
          ([m]) => !m.startsWith(prefix),
        ),
      );
      onChange({
        ...settings,
        modelOptions,
        helperModel: settings.helperModel.startsWith(prefix)
          ? ""
          : settings.helperModel,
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
    const old =
      draft.was === "device"
        ? device.find((d) => d.id === draft.id)
        : undefined;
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

  const edit = (
    c: AccountConnection | DeviceConnection,
    where: "account" | "device",
  ) =>
    setDraft({
      id: c.id,
      kind: c.kind,
      label: c.label,
      baseUrl: c.baseUrl,
      key: "",
      models: c.models.join(", "),
      headers:
        where === "device" ? headerText((c as DeviceConnection).headers) : "",
      where,
      was: where,
      keyHint: "keyHint" in c ? c.keyHint : undefined,
      headerNames: "headerNames" in c ? c.headerNames : undefined,
    });

  // Per-model options.
  const opts: ModelOptions = settings.modelOptions[optionsFor] ?? {};
  const setOpt = (patch: Partial<ModelOptions>) => {
    const next = { ...opts, ...patch };
    for (const k of Object.keys(next) as (keyof ModelOptions)[])
      if (next[k] === undefined || next[k] === "") delete next[k];
    const modelOptions = { ...settings.modelOptions };
    if (Object.keys(next).length) modelOptions[optionsFor] = next;
    else delete modelOptions[optionsFor];
    onChange({ ...settings, modelOptions });
  };
  const extraCheck = parseExtra(opts.extra);
  const num = (v: string) =>
    v.trim() === "" || !Number.isFinite(Number(v)) ? undefined : Number(v);
  const label = (m: ModelInfo) =>
    `${modelTitle(m, settings.modelOptions[m.id]?.alias)}${m.provider ? ` (${m.provider.label})` : ""}`;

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
      const noKey = fresh.filter(
        (p) => !p.key && !PROVIDERS[p.kind].keyOptional,
      ).length;
      setConfigMsg({
        ok: true,
        text: [
          `Imported ${Math.min(fresh.length, room)} provider${fresh.length === 1 ? "" : "s"} and ${Object.keys(parsed.modelOptions).length} model setting${Object.keys(parsed.modelOptions).length === 1 ? "" : "s"}.`,
          noKey
            ? `${noKey} need${noKey === 1 ? "s" : ""} a key: edit to add it.`
            : "",
          ...parsed.skipped,
        ]
          .filter(Boolean)
          .join(" "),
      });
    } catch (e) {
      setConfigMsg({
        ok: false,
        text: e instanceof Error ? e.message : String(e),
      });
    }
  };

  const avatar = (kind: ProviderKind, text: string) => (
    <BrandTile kind={kind} name={text} />
  );
  const iconBtn =
    "flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground";

  const listItem = (
    c: AccountConnection | DeviceConnection,
    where: "account" | "device",
  ) => (
    <li key={c.id} className="flex items-center gap-3 px-4 py-3">
      {avatar(c.kind, c.label)}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium">{c.label}</span>
          <span className="shrink-0 rounded-full bg-surface px-2 py-px text-[11px] text-muted">
            {where === "account" ? t("account") : t("thisDevice")}
          </span>
        </span>
        {providerRefusal(policy, c) && (
          <span className="text-xs text-danger">
            {t("itIsnTUsed", {
              providerRefusal: providerRefusal(policy, c) ?? "",
            })}
          </span>
        )}
        <span className="truncate text-xs text-muted">
          {c.kind === "custom"
            ? new URL(c.baseUrl).host
            : PROVIDERS[c.kind].label}
          {"keyHint" in c && c.keyHint ? t("key", { keyHint: c.keyHint }) : ""}
          {c.models.length
            ? t("model", { length: c.models.length })
            : t("everyModelItLists")}
        </span>
      </span>
      <button
        type="button"
        onClick={() => edit(c, where)}
        aria-label={t("edit", { label: c.label })}
        title={t("edit2")}
        className={iconBtn}
      >
        <EditIcon size={15} />
      </button>
      <button
        type="button"
        onClick={() => void remove(c.id, where)}
        aria-label={t("remove", { label: c.label })}
        title={t("remove2")}
        className={`${iconBtn} hover:text-danger`}
      >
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
    <div className="mt-4 flex flex-col gap-6">
      <Tabs
        label={t("tabs.label")}
        value={tab}
        onChange={setTab}
        tabs={[
          ...(desktop
            ? [
                {
                  id: "local" as const,
                  label: t("tabs.local"),
                  icon: <MonitorIcon size={15} />,
                },
              ]
            : []),
          // Another computer's models, in a browser and in the desktop app (docs/product/local-anywhere.md#on-the-other-device).
          {
            id: "computers" as const,
            label: t("tabs.computers"),
            icon: <MonitorIcon size={15} />,
          },
          {
            id: "providers" as const,
            label: t("tabs.providers"),
            icon: <KeyIcon size={15} />,
          },
          // Connections shared with other accounts, and the ones shared with you (docs/product/sharing.md#shared-models).
          ...(sharedModels
            ? [
                {
                  id: "shared" as const,
                  label: t("tabs.shared"),
                  icon: <UsersIcon size={15} />,
                },
              ]
            : []),
          {
            id: "presets" as const,
            label: t("tabs.presets"),
            icon: <BookIcon size={15} />,
          },
          {
            id: "preferences" as const,
            label: t("tabs.preferences"),
            icon: <SlidersIcon size={15} />,
          },
        ]}
      />
      {tab === "local" && desktop && (
        <LocalModelsSettings onChanged={onLocalChanged} />
      )}
      {tab === "computers" && <AnywhereComputers />}
      {tab === "shared" && sharedModels && <SharedModelsSettings connections={account} onModelsChanged={onModelsChanged} />}
      {tab === "providers" && (
        <div className="flex flex-col gap-4">
          {desktop && <ChatGptPlanSettings onModelsChanged={onModelsChanged} />}
          <p className="text-sm leading-5 text-muted">{t("useYourOwnApi")}</p>
          <p className="flex gap-2.5 rounded-2xl bg-surface px-4 py-3 text-sm leading-5 text-muted">
            <AlertIcon size={16} className="mt-0.5 shrink-0 text-foreground" />
            <span>{t("chatsWithYourOwn")}</span>
          </p>
          {count > 0 && (
            <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border">
              {account.map((c) => listItem(c, "account"))}
              {device.map((c) => listItem(c, "device"))}
            </ul>
          )}
          {error && !draft && <p className="text-sm text-danger">{error}</p>}
          {!draft && count < MAX_CONNECTIONS && (
            <div>
              <h3 className="mb-2 px-1 text-sm font-semibold">
                {count ? t("addAnother") : t("connectAProvider")}
              </h3>
              <input
                value={providerQuery}
                onChange={(e) => setProviderQuery(e.target.value)}
                placeholder={t("searchProviders")}
                aria-label={t("searchProviders")}
                className={`${input} mb-2`}
              />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {PROVIDER_KINDS.filter(
                  (k) =>
                    (!policy?.providers.allow ||
                      policy.providers.allow.includes(k)) &&
                    `${k} ${PROVIDERS[k].label}`
                      .toLowerCase()
                      .includes(providerQuery.trim().toLowerCase()),
                ).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setDraft(blank(k, signedIn))}
                    className="group flex items-center gap-3 rounded-2xl border border-border px-3.5 py-3 text-left transition-colors hover:bg-hover"
                  >
                    {avatar(k, PROVIDERS[k].label)}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm font-medium">
                        {k === "custom"
                          ? t("customServer")
                          : PROVIDERS[k].label}
                      </span>
                      <span className="truncate text-xs text-muted">
                        {t("providerBlurb", { kind: k })}
                      </span>
                    </span>
                    <PlusIcon
                      size={16}
                      className="shrink-0 text-muted transition-colors group-hover:text-foreground"
                    />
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
                    {draft.was ? t("edit2") : t("connect")}{" "}
                    {draft.kind === "custom"
                      ? t("aCustomServer")
                      : PROVIDERS[draft.kind].label}
                  </p>
                  {PROVIDERS[draft.kind].keysUrl && (
                    <a
                      href={PROVIDERS[draft.kind].keysUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="text-xs text-muted underline hover:text-foreground"
                    >
                      {t("getAnApiKey")}
                    </a>
                  )}
                </div>
              </div>
              {PROVIDERS[draft.kind].editableUrl &&
                field(
                  "Server address",
                  <input
                    value={draft.baseUrl}
                    onChange={(e) =>
                      setDraft({ ...draft, baseUrl: e.target.value })
                    }
                    placeholder={t("httpsYourServerExample")}
                    className={input}
                  />,
                )}
              {field(
                "API key",
                <input
                  type="password"
                  autoComplete="off"
                  value={draft.key}
                  onChange={(e) => setDraft({ ...draft, key: e.target.value })}
                  placeholder={
                    draft.was
                      ? t("savedLeaveEmptyTo", {
                          hasHint: String(!!draft.keyHint),
                          keyHint: draft.keyHint ?? "",
                        })
                      : PROVIDERS[draft.kind].keyOptional
                        ? t("optional")
                        : t("pasteYourKey")
                  }
                  className={input}
                />,
              )}
              {field(
                "Name",
                <input
                  value={draft.label}
                  onChange={(e) =>
                    setDraft({ ...draft, label: e.target.value })
                  }
                  placeholder={PROVIDERS[draft.kind].label}
                  className={input}
                />,
              )}
              <details className="group rounded-xl border border-border px-3.5 py-2.5 open:pb-3.5">
                <summary className="flex cursor-pointer list-none items-center justify-between text-sm text-muted select-none hover:text-foreground">
                  {t("advanced")}
                  <ChevronDownIcon
                    size={14}
                    className="transition-transform group-open:rotate-180"
                  />
                </summary>
                <div className="mt-3 flex flex-col gap-3">
                  {field(
                    "Models to show",
                    <input
                      value={draft.models}
                      onChange={(e) =>
                        setDraft({ ...draft, models: e.target.value })
                      }
                      placeholder={t("everyModelItLists2")}
                      className={input}
                    />,
                    "Comma-separated ids. Any id works, even unlisted ones.",
                  )}
                  {field(
                    "Extra headers",
                    <textarea
                      value={draft.headers}
                      onChange={(e) =>
                        setDraft({ ...draft, headers: e.target.value })
                      }
                      rows={2}
                      placeholder={
                        draft.headerNames?.length
                          ? t("savedLeaveEmptyTo2", {
                              join: draft.headerNames.join(", "),
                            })
                          : t("openaiOrganizationOrg123")
                      }
                      className={`${input} resize-y font-mono text-xs`}
                    />,
                    "One per line, optional.",
                  )}
                </div>
              </details>
              {signedIn ? (
                <div className="flex items-center justify-between gap-3 text-sm">
                  <span>
                    {t("keepInMyAccount")}
                    <span className="block text-xs text-muted">
                      {draft.where === "account"
                        ? t("encryptedOnTheServer")
                        : t("onlyInThisBrowser")}
                    </span>
                  </span>
                  <Switch
                    checked={draft.where === "account"}
                    onChange={(v) =>
                      setDraft({ ...draft, where: v ? "account" : "device" })
                    }
                    label={t("keepInMyAccount")}
                  />
                </div>
              ) : (
                <p className="text-xs text-muted">{t("keptOnlyInThis")}</p>
              )}
              {test && (
                <p
                  className={`rounded-xl px-3 py-2 text-sm ${test.ok ? "bg-surface text-foreground" : "bg-surface text-danger"}`}
                >
                  {test.ok
                    ? t("connectedModel", {
                        length: test.models.length,
                        list: format.list(test.models.slice(0, 4), "and"),
                        more: String(test.models.length > 4),
                      })
                    : test.error}
                </p>
              )}
              {error && <p className="text-sm text-danger">{error}</p>}
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => (
                    setDraft(null),
                    setTest(null),
                    setError(null)
                  )}
                  className="rounded-full px-4 py-2 text-sm text-muted hover:bg-hover"
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runTest()}
                  className={secondaryBtn}
                >
                  {t("testConnection")}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void save()}
                  className="rounded-full bg-foreground px-5 py-2 text-sm font-medium text-background transition-opacity hover:opacity-85 disabled:opacity-50"
                >
                  {t("save")}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "presets" && (
        <PresetsSettings settings={settings} onChange={onChange} models={models} bases={bases} />
      )}
      {tab === "preferences" && (
        <>
          <Group title={t("groups.helper")}>
            <Row title={t("helperModel")} hint={t("namesChatsUpdatesMemory")}>
              <select
                value={settings.helperModel}
                onChange={(e) =>
                  onChange({ ...settings, helperModel: e.target.value })
                }
                aria-label={t("helperModel")}
                className={`${input} sm:w-64`}
              >
                <option value="">{t("theChatSOwn")}</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {label(m)}
                  </option>
                ))}
              </select>
            </Row>
            <SpendLimitsRow
              limits={settings.spendLimits}
              onChange={(spendLimits) => onChange({ ...settings, spendLimits })}
            />
          </Group>
          <Group title={t("groups.perModel")}>
            <Row
              title={t("modelOptions")}
              hint={t("settingsForOneModel")}
              stack
            >
              <select
                value={optionsFor}
                onChange={(e) => setOptionsFor(e.target.value)}
                aria-label={t("modelToSetUp")}
                className={input}
              >
                <option value="">{t("chooseAModel")}</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {label(m)}
                    {settings.modelOptions[m.id] ? " ✓" : ""}
                  </option>
                ))}
              </select>
              {optionsFor && (
                <div key={optionsFor} className="grid gap-3 sm:grid-cols-2">
                  <input
                    value={opts.alias ?? ""}
                    onChange={(e) =>
                      setOpt({ alias: e.target.value || undefined })
                    }
                    placeholder={t("displayName")}
                    aria-label={t("displayName")}
                    className={input}
                  />
                  {/* Only the levels this model takes; a model without an effort setting gets no list. */}
                  {effortChoices(optionsFor).length > 0 && (
                    <select
                      value={opts.reasoningEffort ?? ""}
                      onChange={(e) =>
                        setOpt({ reasoningEffort: e.target.value || undefined })
                      }
                      aria-label={t("reasoningEffort")}
                      className={input}
                    >
                      <option value="">
                        {t("reasoningEffort2")}{" "}
                        {isExternalModel(optionsFor)
                          ? t("provider")
                          : t("model2")}{" "}
                        {t("default")}
                      </option>
                      {effortChoices(optionsFor).map((l) => (
                        <option key={l} value={l}>
                          {t("reasoningEffort3", { l })}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    max={2}
                    defaultValue={opts.temperature ?? ""}
                    onBlur={(e) => setOpt({ temperature: num(e.target.value) })}
                    placeholder={t("temperature", {
                      temperature: settings.temperature,
                    })}
                    aria-label={t("temperature2")}
                    className={input}
                  />
                  <input
                    type="number"
                    step={0.05}
                    min={0}
                    max={1}
                    defaultValue={opts.topP ?? ""}
                    onBlur={(e) => setOpt({ topP: num(e.target.value) })}
                    placeholder={t("topPDefault")}
                    aria-label={t("topP")}
                    className={input}
                  />
                  <input
                    type="number"
                    min={16}
                    max={128000}
                    defaultValue={opts.maxTokens ?? ""}
                    onBlur={(e) => setOpt({ maxTokens: num(e.target.value) })}
                    placeholder={t("maxReplyTokens", {
                      maxTokens: settings.maxTokens,
                    })}
                    aria-label={t("maxReplyTokens2")}
                    className={input}
                  />
                  <textarea
                    value={opts.systemPrompt ?? ""}
                    onChange={(e) =>
                      setOpt({ systemPrompt: e.target.value || undefined })
                    }
                    rows={3}
                    placeholder={t("instructionsForThisModel")}
                    aria-label={t("instructionsForThisModel2")}
                    className={`${input} resize-y sm:col-span-2`}
                  />
                  {isExternalModel(optionsFor) && (
                    <div className="sm:col-span-2">
                      <textarea
                        value={opts.extra ?? ""}
                        onChange={(e) =>
                          setOpt({ extra: e.target.value || undefined })
                        }
                        rows={3}
                        placeholder={t("rawRequestFieldsJson")}
                        aria-label={t("rawRequestFields")}
                        className={`${input} resize-y font-mono text-xs`}
                      />
                      {typeof extraCheck === "string" && (
                        <p className="mt-1 text-xs text-danger">{extraCheck}</p>
                      )}
                    </div>
                  )}
                  <div className="sm:col-span-2">
                    <button
                      type="button"
                      onClick={() =>
                        setOpt({
                          alias: undefined,
                          reasoningEffort: undefined,
                          temperature: undefined,
                          topP: undefined,
                          maxTokens: undefined,
                          systemPrompt: undefined,
                          extra: undefined,
                        })
                      }
                      className={secondaryBtn}
                    >
                      {t("clearThisModelS")}
                    </button>
                  </div>
                </div>
              )}
            </Row>
          </Group>
          <Group title={t("groups.file")}>
            <Row
              title={t("modelSetupFile")}
              hint={t("yourProvidersHelperModel")}
            >
              <label className="flex items-center gap-2 text-sm">
                <Switch
                  checked={includeKeys}
                  onChange={setIncludeKeys}
                  label={t("includeKeys")}
                />{" "}
                {t("includeThisDeviceS")}
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    downloadFile(
                      "neuralgtr-models.json",
                      exportConfig(
                        [...account, ...device],
                        settings,
                        includeKeys,
                      ),
                      "application/json",
                    )
                  }
                  className={secondaryBtn}
                >
                  {t("export")}
                </button>
                <button
                  type="button"
                  onClick={() => fileInput.current?.click()}
                  className={secondaryBtn}
                >
                  {t("import")}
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
              {configMsg && (
                <p
                  className={`text-sm ${configMsg.ok ? "text-muted" : "text-danger"}`}
                >
                  {configMsg.text}
                </p>
              )}
            </Row>
          </Group>
        </>
      )}
    </div>
  );
}

/**
 * Dollar limits on what your own keys spend, per chat and per day (docs/product/web.md#spending-limits). Typed
 * freely and read when the field loses focus; empty or 0 is no limit.
 */
function SpendLimitsRow({
  limits,
  onChange,
}: {
  limits: SpendLimits | undefined;
  onChange: (l: SpendLimits | undefined) => void;
}) {
  const t = useTranslations("settings.models");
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
        <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2">
          $
        </span>
        <input
          type="text"
          inputMode="decimal"
          placeholder={t("noLimit")}
          value={draft[key] ?? (limits?.[key] ? String(limits[key]) : "")}
          onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))}
          onBlur={() => commit(key)}
          onKeyDown={(e) => e.key === "Enter" && commit(key)}
          aria-label={t("spendingLimit", { value: label.toLowerCase() })}
          className={`${input} w-32 pl-6 text-foreground`}
        />
      </span>
    </label>
  );
  return (
    <Row title={t("spendingLimits")} hint={t("forYourOwnKeys")}>
      {field("chat", "Per chat")}
      {field("day", "Per day")}
    </Row>
  );
}
