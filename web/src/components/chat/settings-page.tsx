"use client";

import { useFormatter, useTranslations } from "next-intl";
import { REALTIME_MODEL, REALTIME_VOICES, TRANSCRIBE_MODEL } from "@/lib/voice/realtime-request";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { AccountSettings, DeleteAccountRow, ExportAccountRow, GoogleNotice, useAccountDetails } from "@/components/account/account-settings";
import {
  ArrowLeftIcon,
  BookIcon,
  BulbIcon,
  CloseIcon,
  CanvasIcon,
  CodeIcon,
  ChartIcon,
  DownloadIcon,
  InfoIcon,
  FileIcon,
  MonitorIcon,
  MoonIcon,
  GlobeIcon,
  KeyboardIcon,
  SettingsIcon,
  ShieldIcon,
  SparkleIcon,
  SpeakerIcon,
  SunIcon,
  TerminalIcon,
  LinkIcon,
  UserIcon,
} from "@/components/ui/icons";
import { useAnalyticsChoice } from "@/hooks/use-analytics-choice";
import type { AccountSync } from "@/hooks/use-account-sync";
import type { Knowledge } from "@/hooks/use-knowledge";
import type { AccountFeaturesControl } from "@/hooks/use-account-features";
import { ACCOUNT_FEATURES, type AccountFeature } from "@/lib/accounts/features";
import type { ModelInfo } from "@/lib/chat/api-client";
import { ago } from "@/lib/accounts/client";
import { isAccountSection, type AccountSection, type GoogleResult } from "@/lib/accounts/settings-link";
import { backupJson, downloadFile, parseBackup } from "@/lib/chat/chat-export";
import { DEFAULT_SETTINGS } from "@/lib/chat/conversation-store";
import { detectLocation } from "@/lib/chat/location";
import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import { MAX_TOOL_ROUNDS, MAX_TOOL_ROUNDS_LIMIT } from "@/lib/tools/chat-tools";
import { usePlugins } from "@/lib/desktop/plugins-client";
import { BUILT_IN_THEMES, builtInId } from "@/lib/built-in-themes";
import { selectKey } from "@/lib/i18n/core";
import { applyTheme, type CustomTheme, type Theme } from "@/lib/theme";
import { SPEECH_LANGUAGES } from "@/lib/voice/voice";
import type { ChatSettings, Conversation, Memory, MemoryCategory, Project } from "@/types/chat";

import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";

import { EditorSetup } from "@/components/code/editor-setup";
import { RememberedSettings } from "./remembered-settings";
import { ScreenControlSettings } from "./screen-control-settings";
import { AboutSettings } from "./about-settings";
import { BrowserSettings } from "./browser-settings";
import { CodeSettingsSection } from "./code-settings";
import { ConnectorsSettings } from "./connectors-settings";
import { KnowledgeSettings } from "./knowledge-settings";
import { KeepAwakeRow } from "./keep-awake-row";
import { LanguageRow } from "./language-row";
import { MemorySettings, type MemoryPatch } from "./memory-settings";
import { SkillsSettings } from "./skills-settings";
import { ModelsSettings, type ModelsTab } from "./models-settings";
import { SearchBackendSettings } from "./search-backend-settings";
import { ShortcutsSettings } from "./shortcuts-settings";
import { Group, input, Row, secondaryBtn, Switch } from "./settings-controls";

/** A language code in the user's own language ("tr" -> "Turkish"), from the browser. */
function languageLabel(code: string): string {
  try {
    const name = new Intl.DisplayNames([typeof navigator === "undefined" ? "en" : navigator.language], { type: "language" }).of(code);
    return name ? name.charAt(0).toUpperCase() + name.slice(1) : code;
  } catch {
    return code;
  }
}

interface SettingsPageProps {
  open: boolean;
  /** The section to open on (default General). */
  section?: SectionId;
  /** The Models tab to open on (the picker's "Add a local model" / "Add an API key"). */
  modelsTab?: ModelsTab;
  onClose: () => void;
  settings: ChatSettings;
  onChange: (settings: ChatSettings) => void;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  /** A theme in use on top of light or dark, ours or a plugin's, and picking one (docs/product/web.md#themes). */
  customTheme: CustomTheme | null;
  onCustomTheme: (theme: CustomTheme | null) => void;
  serverError: string | null;
  onRetryServer: () => void;
  conversations: Conversation[];
  /** Adds chats from a backup; returns how many were new. */
  onImport: (chats: Conversation[]) => number;
  onClearAll: () => void;
  memories: Memory[];
  projects: Project[];
  onAddMemory: (text: string, category: MemoryCategory, projectId?: string) => void;
  onUpdateMemory: (id: string, patch: MemoryPatch) => void;
  onDeleteMemory: (id: string) => void;
  onClearMemories: () => void;
  knowledge: Knowledge;
  /** Someone is signed in: their account's sections show (docs/product/accounts.md#in-settings). */
  signedIn: boolean;
  /** Connections can be shared with other accounts here (docs/product/sharing.md#shared-models). */
  sharedModels?: boolean;
  /** What goes through the account here, each with its switch in Your data. */
  features: AccountFeaturesControl;
  /** Their name or email changed. */
  onAccountChanged: () => void;
  /** What the Google round trip that opened Settings did. */
  googleResult?: GoogleResult | null;
  /** Account sync (docs/product/sync.md); "off" when nobody is signed in. */
  accountSync?: AccountSync;
  /** Every model listed, the user's own providers' included (Settings → Models). */
  models?: ModelInfo[];
}

export type SettingsSection = SectionId;
type SectionId = "general" | "appearance" | "shortcuts" | "browser" | "models" | "responses" | "tools" | "connectors" | "skills" | "code" | "memory" | "knowledge" | "voice" | AccountSection | "data" | "about";

const SECTIONS: { id: SectionId; icon: ReactNode }[] = [
  { id: "general", icon: <SettingsIcon size={17} /> },
  { id: "appearance", icon: <SunIcon size={17} /> },
  { id: "models", icon: <CanvasIcon size={17} /> },
  { id: "responses", icon: <SparkleIcon size={17} /> },
  { id: "tools", icon: <TerminalIcon size={17} /> },
  { id: "connectors", icon: <LinkIcon size={17} /> },
  { id: "memory", icon: <BulbIcon size={17} /> },
  { id: "knowledge", icon: <BookIcon size={17} /> },
  { id: "voice", icon: <SpeakerIcon size={17} /> },
  { id: "skills", icon: <FileIcon size={17} /> },
  { id: "code", icon: <CodeIcon size={17} /> },
  { id: "browser", icon: <GlobeIcon size={17} /> },
  { id: "shortcuts", icon: <KeyboardIcon size={17} /> },
  { id: "profile", icon: <UserIcon size={17} /> },
  { id: "security", icon: <ShieldIcon size={17} /> },
  { id: "devices", icon: <MonitorIcon size={17} /> },
  { id: "usage", icon: <ChartIcon size={17} /> },
  { id: "data", icon: <DownloadIcon size={17} /> },
  { id: "about", icon: <InfoIcon size={17} /> },
];

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/**
 * Themes from your turned-on plugins (desktop app, docs/product/code.md#plugins), under the built-in ones. A saved
 * theme whose plugin was turned off or changed it is dropped or updated once the list has loaded.
 */
function PluginThemes({ current, onPick }: { current: CustomTheme | null; onPick: (t: CustomTheme | null) => void }) {
  const tr = useTranslations("settings.page");
  const { plugins } = usePlugins();
  const themes = useMemo(
    () =>
      (plugins ?? []).flatMap((p) =>
        p.approved ? (p.themes ?? []).map((t): CustomTheme => ({ key: `${p.id}/${t.id}`, name: t.name, base: t.base, colors: t.colors })) : [],
      ),
    [plugins],
  );
  useEffect(() => {
    if (!plugins || !current || builtInId(current)) return;
    const now = themes.find((t) => t.key === current.key);
    if (!now) onPick(null);
    else if (JSON.stringify(now) !== JSON.stringify(current)) onPick(now);
  }, [plugins, current, themes, onPick]);
  if (!themes.length) return null;
  return (
    <div className="mt-3 grid grid-cols-2 gap-3 sm:max-w-md sm:grid-cols-3" role="radiogroup" aria-label={tr("pluginThemes")}>
      {themes.map((t) => (
        <button
          key={t.key}
          type="button"
          role="radio"
          aria-checked={current?.key === t.key}
          onClick={() => onPick(t)}
          className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-sm transition-colors ${current?.key === t.key ? "border-foreground font-medium" : "border-border hover:bg-hover"}`}
        >
          <span className="flex shrink-0 overflow-hidden rounded-full border border-border" aria-hidden>
            <span className="size-3.5" style={{ background: t.colors.background ?? (t.base === "dark" ? "#212121" : "#ffffff") }} />
            <span className="size-3.5" style={{ background: t.colors.accent ?? (t.base === "dark" ? "#ececec" : "#0d0d0d") }} />
          </span>
          <span className="truncate">{t.name}</span>
        </button>
      ))}
    </div>
  );
}

/** The colours a theme preview is drawn in: a small window with a sidebar, a message and a reply. */
interface PreviewColors {
  bg: string;
  side: string;
  line: string;
  bubble: string;
  accent: string;
}
const PREVIEW: Record<"light" | "dark", PreviewColors> = {
  light: { bg: "#ffffff", side: "#f4f4f4", line: "#dcdcdc", bubble: "#ececec", accent: "#0d0d0d" },
  dark: { bg: "#212121", side: "#171717", line: "#3d3d3d", bubble: "#323232", accent: "#ececec" },
};
const previewOf = ({ colors: c }: CustomTheme): PreviewColors => ({ bg: c.background, side: c.sidebar, line: c.border, bubble: c["accent-soft"], accent: c.accent });

function ThemePreview({ colors: c }: { colors: PreviewColors }) {
  return (
    <span className="flex h-full w-full" style={{ background: c.bg }}>
      <span className="flex w-1/4 flex-col gap-1 p-1.5" style={{ background: c.side }}>
        <span className="h-1 w-full rounded-full" style={{ background: c.line }} />
        <span className="h-1 w-3/4 rounded-full" style={{ background: c.line }} />
        <span className="h-1 w-4/5 rounded-full" style={{ background: c.line }} />
      </span>
      <span className="flex flex-1 flex-col gap-1.5 p-2">
        <span className="h-2.5 w-2/5 self-end rounded-full" style={{ background: c.bubble }} />
        <span className="h-1 w-4/5 rounded-full" style={{ background: c.line }} />
        <span className="h-1 w-3/5 rounded-full" style={{ background: c.line }} />
        <span className="mt-auto flex h-3 w-full items-center justify-end rounded-md border px-0.5" style={{ borderColor: c.line }}>
          <span className="size-1.5 rounded-full" style={{ background: c.accent }} />
        </span>
      </span>
    </span>
  );
}

/**
 * Our own themes (lib/built-in-themes.ts), light ones then dark ones. Pointing at one, or reaching it with the keyboard,
 * shows the whole app in it; leaving puts the chosen one back, and a click keeps it.
 */
function BuiltInThemes({ theme, current, onPick }: { theme: Theme; current: CustomTheme | null; onPick: (t: CustomTheme) => void }) {
  const t = useTranslations("settings.page");
  const restore = useRef(() => {});
  useEffect(() => {
    restore.current = () => applyTheme(theme, current);
  }, [theme, current]);
  // Settings closed with the pointer still on one.
  useEffect(() => () => restore.current(), []);
  return (["light", "dark"] as const).map((base) => (
    <div key={base} className="mt-5">
      <p className="mb-2 text-xs text-muted">{t("paletteGroups", { base })}</p>
      <div className="grid grid-cols-2 gap-3 sm:max-w-lg sm:grid-cols-4" role="radiogroup" aria-label={t("paletteGroups", { base })} onPointerLeave={() => restore.current()} onBlur={() => restore.current()}>
        {BUILT_IN_THEMES.filter((x) => x.base === base).map((x) => {
          const on = current?.key === x.key;
          return (
            <button
              key={x.key}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onPick(x)}
              onPointerEnter={(e) => e.pointerType === "mouse" && applyTheme(theme, x)}
              onFocus={(e) => e.currentTarget.matches(":focus-visible") && applyTheme(theme, x)}
              className="group flex min-w-0 flex-col gap-1.5 text-left text-sm"
            >
              <span
                className={`block aspect-[16/10] w-full overflow-hidden rounded-xl border transition-[border-color,box-shadow] ${
                  on ? "border-foreground ring-2 ring-foreground/15" : "border-border group-hover:border-muted"
                }`}
              >
                <ThemePreview colors={previewOf(x)} />
              </span>
              <span className={`px-0.5 leading-5 ${on ? "font-medium" : "text-foreground/80"}`}>{t("palettes", { id: selectKey(x.name) })}</span>
            </button>
          );
        })}
      </div>
    </div>
  ));
}

const THEMES: { value: Theme; icon: ReactNode }[] = [
  { value: "system", icon: <MonitorIcon size={14} /> },
  { value: "light", icon: <SunIcon size={14} /> },
  { value: "dark", icon: <MoonIcon size={14} /> },
];

/**
 * Settings as a large panel over the chat (full screen on phones). A native <dialog> opened with showModal() gives the
 * focus trap and Esc for free; a click on the dimmed chat around it closes it, like the app's other dialogs.
 */
export function SettingsPage(props: SettingsPageProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedBackdrop = useRef(false);
  const { open } = props;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // The section that was asked for (Cmd+/ opens Keyboard shortcuts), not the first in the list.
      d.querySelector<HTMLElement>('nav [aria-current="page"]')?.focus();
    }
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={props.onClose}
      aria-labelledby="settings-title"
      onPointerDown={(e) => (pressedBackdrop.current = e.target === ref.current)}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === ref.current) props.onClose();
        pressedBackdrop.current = false;
      }}
      className="m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden bg-background p-0 text-foreground max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)] backdrop:bg-black/40 backdrop:backdrop-blur-[3px] md:m-auto md:h-[min(46rem,calc(100dvh-4rem))] md:w-[min(64rem,calc(100vw-4rem))] md:rounded-2xl md:border md:border-border md:shadow-pop"
    >
      {/* Mounted only while open, so its local state (section, confirmations, drafts) resets on close. */}
      {open && <SettingsBody {...props} />}
    </dialog>
  );
}

function SettingsBody(props: SettingsPageProps) {
  const tr = useTranslations("settings.page");
  const desktop = useDesktopBridge();
  // Keys can be kept in the account: signed in (whether or not sync is on), unless the account's providers are turned
  // off here. Settings → Models and Search with both follow it.
  const providersSignedIn = props.features.signedIn && !props.features.off("providers");
  const { onClose, settings, onChange } = props;
  const [asked, setSection] = useState<SectionId>(props.section ?? "general");
  // Signed out meanwhile, or never in: the account's sections aren't there.
  const section = isAccountSection(asked) && !props.signedIn ? "general" : asked;
  const details = useAccountDetails(props.signedIn && (isAccountSection(section) || section === "data" || section === "about"), props.onAccountChanged);
  // Phones show the sections as a scrolling row: the one that is open is always in view. A frame later, because the
  // dialog around this opens after it has mounted, and a closed one can't scroll.
  const currentTab = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => currentTab.current?.scrollIntoView({ block: "nearest", inline: "center" }));
    return () => cancelAnimationFrame(id);
  }, [section]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [importMsg, setImportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // Free-form text while typing; clamped to 1-8192 when the field loses focus.
  const [maxTokensDraft, setMaxTokensDraft] = useState<string | null>(null);

  const set = <K extends keyof ChatSettings>(key: K, value: ChatSettings[K]) => onChange({ ...settings, [key]: value });
  const commitMaxTokens = () => {
    if (maxTokensDraft === null) return;
    const n = Math.round(Number(maxTokensDraft));
    if (maxTokensDraft.trim() && Number.isFinite(n)) set("maxTokens", Math.max(1, Math.min(8192, n)));
    setMaxTokensDraft(null);
  };

  const saved = props.conversations.filter((c) => c.messages.length > 0);
  const current = SECTIONS.find((s) => s.id === section)!;
  const themeLabels: Record<Theme, string> = { system: tr("themes.system"), light: tr("themes.light"), dark: tr("themes.dark") };
  const intros: Record<SectionId, string> = {
    general: tr("intros.general"),
    appearance: tr("intros.appearance"),
    shortcuts: tr("intros.shortcuts"),
    browser: tr("intros.browser"),
    models: tr("intros.models"),
    responses: tr("intros.responses"),
    tools: tr("intros.tools"),
    connectors: tr("intros.connectors"),
    skills: tr("intros.skills"),
    code: tr("intros.code"),
    memory: tr("intros.memory"),
    knowledge: tr("intros.knowledge"),
    voice: tr("intros.voice"),
    profile: tr("intros.profile"),
    security: tr("intros.security"),
    devices: tr("intros.devices"),
    usage: tr("intros.usage"),
    data: tr("intros.data"),
    about: tr("intros.about"),
  };
  const sectionLabels: Record<SectionId, string> = {
    general: tr("sections.general"),
    appearance: tr("sections.appearance"),
    shortcuts: tr("sections.shortcuts"),
    browser: tr("sections.browser"),
    models: tr("sections.models"),
    responses: tr("sections.responses"),
    tools: tr("sections.tools"),
    connectors: tr("sections.connectors"),
    skills: tr("sections.skills"),
    code: tr("sections.code"),
    memory: tr("sections.memory"),
    knowledge: tr("sections.knowledge"),
    voice: tr("sections.voice"),
    profile: tr("sections.profile"),
    security: tr("sections.security"),
    devices: tr("sections.devices"),
    usage: tr("sections.usage"),
    data: tr("sections.data"),
    about: tr("sections.about"),
  };

  const importFile = async (file: File) => {
    try {
      const chats = parseBackup(await file.text());
      const added = props.onImport(chats);
      setImportMsg({
        ok: true,
        text: added ? tr("imported", { count: added }) : tr("alreadyHere"),
      });
    } catch (e) {
      setImportMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="flex h-full flex-col md:flex-row">
      {/* Phones: a top bar with the way back, then the sections as a scrolling row of tabs. */}
      <header data-titlebar="page" className="flex h-14 shrink-0 items-center gap-2 px-3 md:hidden">
        <button
          type="button"
          onClick={onClose}
          aria-label={tr("backToChat")}
          title={tr("backToChatEsc")}
          className="flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground"
        >
          <ArrowLeftIcon size={19} />
        </button>
        <h1 id="settings-title" className="text-lg font-semibold tracking-tight">
          {tr("settings")}
        </h1>
      </header>

      {/* Wider screens: the sections down the panel's left side. */}
      <aside className="flex shrink-0 flex-col border-b border-border md:w-56 md:border-r md:border-b-0 md:bg-sidebar">
        <p className="px-6 pt-6 pb-3 text-lg font-semibold tracking-tight max-md:hidden" aria-hidden>
          {tr("settings")}
        </p>
        <nav aria-label={tr("settingsSections")} className="flex gap-1 overflow-x-auto px-3 pb-2 md:flex-1 md:flex-col md:gap-0.5 md:overflow-y-auto md:pt-1 md:pb-4">
          {/* One list, the settings people change most first (SECTIONS' order), then the signed-in account's. */}
          {SECTIONS.filter((s) => (s.id === "code" || s.id === "browser" ? desktop : !isAccountSection(s.id) || props.signedIn)).map((s) => (
            <Fragment key={s.id}>
              {s.id === "profile" && <p className="px-3 pt-4 pb-1 text-xs text-muted max-md:hidden">{tr("groups.account")}</p>}
              <button
                ref={section === s.id ? currentTab : undefined}
                type="button"
                onClick={() => setSection(s.id)}
                aria-current={section === s.id ? "page" : undefined}
                className={`flex min-h-9 shrink-0 items-center gap-3 rounded-full px-3.5 py-2 text-sm whitespace-nowrap transition-colors md:rounded-lg md:px-3 ${
                  section === s.id ? "bg-hover font-medium text-foreground" : "text-foreground/80 hover:bg-hover hover:text-foreground"
                }`}
              >
                <span className={`max-md:hidden ${section === s.id ? "" : "text-muted"}`}>{s.icon}</span>
                {sectionLabels[s.id]}
              </button>
            </Fragment>
          ))}
        </nav>
      </aside>

      <main className="relative min-h-0 flex-1 overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          aria-label={tr("backToChat")}
          title={tr("backToChatEsc")}
          className="sticky top-3 z-10 float-right mr-3 flex h-9 w-9 items-center justify-center rounded-full bg-background text-muted transition-colors hover:bg-hover hover:text-foreground max-md:hidden"
        >
          <CloseIcon size={18} />
        </button>
        <div className="mx-auto flex max-w-2xl flex-col gap-8 px-4 pb-12 sm:px-8">
          <div className="mt-6 md:mt-7">
            <h2 className="text-xl font-semibold tracking-tight">{sectionLabels[current.id]}</h2>
            <p className="mt-1 text-sm leading-6 text-muted">{intros[current.id]}</p>
          </div>

            {section === "general" && (
              <>
                <ManagedPolicyRow />
                <Group title={tr("groups.look")}>
                  <LanguageRow />
                  <Row title={tr("showTips")} hint={tr("smallHintsNextTo")}>
                    <Switch
                      checked={settings.tips !== false}
                      onChange={(v) => onChange({ ...settings, tips: v, tipsSeen: v ? [] : (settings.tipsSeen ?? []) })}
                      label={tr("showTips")}
                    />
                  </Row>
                </Group>
                {desktop && (
                  <Group title={tr("groups.computer")}>
                    <KeepAwakeRow />
                  </Group>
                )}
                <Group title={tr("groups.context")}>
                  <LocationRow value={settings.location} onChange={(v) => set("location", v)} />
                </Group>
                <Group title={tr("groups.connection")}>
                  <Row title={tr("modelServer")} hint={props.serverError ?? tr("connected")}>
                    <button type="button" onClick={props.onRetryServer} className={secondaryBtn}>
                      {tr("reconnect")}
                    </button>
                  </Row>
                </Group>
                <Group title={tr("groups.reset")} tone="danger">
                  <Row title={tr("resetSettings")} hint={tr("putEverySettingExcept")}>
                    <button
                      type="button"
                      onClick={() => onChange({ ...DEFAULT_SETTINGS, model: settings.model, tipsSeen: settings.tipsSeen ?? [] })}
                      className={secondaryBtn}
                    >
                      {tr("resetToDefaults")}
                    </button>
                  </Row>
                </Group>
              </>
            )}

            {section === "appearance" && (
              <Group>
                <Row title={tr("theme")} stack>
                  <div className="grid grid-cols-3 gap-3 sm:max-w-lg" role="radiogroup" aria-label={tr("theme")}>
                    {THEMES.map((t) => {
                      const on = !props.customTheme && props.theme === t.value;
                      return (
                        <button
                          key={t.value}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => props.onThemeChange(t.value)}
                          className="group flex flex-col gap-2 text-left text-sm"
                        >
                          <span
                            className={`relative block aspect-[16/10] overflow-hidden rounded-xl border transition-[border-color,box-shadow] ${
                              on ? "border-foreground ring-2 ring-foreground/15" : "border-border group-hover:border-muted"
                            }`}
                          >
                            {t.value === "system" ? (
                              <>
                                <ThemePreview colors={PREVIEW.light} />
                                <span className="absolute inset-0" style={{ clipPath: "polygon(55% 0, 100% 0, 100% 100%, 35% 100%)" }}>
                                  <ThemePreview colors={PREVIEW.dark} />
                                </span>
                              </>
                            ) : (
                              <ThemePreview colors={PREVIEW[t.value === "dark" ? "dark" : "light"]} />
                            )}
                          </span>
                          <span className={`flex items-center gap-1.5 px-0.5 ${on ? "font-medium" : "text-foreground/80"}`}>
                            <span className="text-muted">{t.icon}</span>
                            {themeLabels[t.value]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <BuiltInThemes theme={props.theme} current={props.customTheme} onPick={props.onCustomTheme} />
                  <PluginThemes current={props.customTheme} onPick={props.onCustomTheme} />
                </Row>
              </Group>
            )}

            {section === "shortcuts" && <ShortcutsSettings />}

            {section === "browser" && desktop && <BrowserSettings />}

            {section === "models" && (
              <ModelsSettings
                settings={settings}
                onChange={onChange}
                models={props.models ?? []}
                // The desktop app is signed in whether or not sync is on; its own switch decides the account's providers.
                signedIn={providersSignedIn}
                sharedModels={providersSignedIn && props.sharedModels === true}
                onModelsChanged={props.onRetryServer}
                tab={props.modelsTab}
                bases={props.knowledge.bases}
              />
            )}

            {section === "responses" && (
              <>
                <Group title={tr("groups.instructions")}>
                  <Row title={tr("systemPrompt")} hint={tr("optionalInstructionsSentAt")} stack>
                    <textarea
                      value={settings.systemPrompt}
                      onChange={(e) => set("systemPrompt", e.target.value)}
                      rows={6}
                      placeholder={tr("none")}
                      aria-label={tr("systemPrompt")}
                      className={`${input} resize-y`}
                    />
                  </Row>
                </Group>
                <Group title={tr("groups.replies")}>
                  <Row title={tr("sendWith")} hint={tr("whichKeySendsA")}>
                    <select
                      value={settings.sendKey ?? "enter"}
                      onChange={(e) => set("sendKey", e.target.value as ChatSettings["sendKey"])}
                      aria-label={tr("sendWith")}
                      className="max-w-44 rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted"
                    >
                      <option value="enter">{tr("enter")}</option>
                      <option value="mod-enter">{isMac() ? tr("enter2") : tr("ctrlEnter")}</option>
                    </select>
                  </Row>
                  <Row title={tr("temperature", { value: settings.temperature.toFixed(1) })} hint={tr("lowerIsMoreFocused")}>
                    <input
                      type="range"
                      min={0}
                      max={1.5}
                      step={0.1}
                      value={settings.temperature}
                      onChange={(e) => set("temperature", Number(e.target.value))}
                      aria-label={tr("temperature2")}
                      className="w-full accent-[var(--accent)] sm:w-64"
                    />
                  </Row>
                  <Row title={tr("maxReplyLength")} hint={tr("upperLimitOnTokens")}>
                    <input
                      type="number"
                      min={1}
                      max={8192}
                      value={maxTokensDraft ?? settings.maxTokens}
                      onChange={(e) => setMaxTokensDraft(e.target.value)}
                      onBlur={commitMaxTokens}
                      onKeyDown={(e) => e.key === "Enter" && commitMaxTokens()}
                      aria-label={tr("maxTokens")}
                      className={`${input} sm:w-40`}
                    />
                  </Row>
                </Group>
              </>
            )}

            {section === "tools" && (
              <>
                <Group title={tr("groups.web")}>
                  <Row title={tr("automaticWebSearch")} hint={tr("theModelSearchesThe")}>
                    <Switch checked={settings.autoSearch} onChange={(v) => set("autoSearch", v)} label={tr("letTheModelDecide")} />
                  </Row>
                  <SearchBackendSettings signedIn={providersSignedIn} />
                  <Row title={tr("readLinkedPages")} hint={tr("whenAMessageHas")}>
                    <Switch checked={settings.readLinks} onChange={(v) => set("readLinks", v)} label={tr("readLinkedPages")} />
                  </Row>
                  <Row title={tr("citationNumbers")} hint={tr("show12After")}>
                    <Switch checked={!!settings.citations} onChange={(v) => set("citations", v)} label={tr("showCitationNumbersAnd")} />
                  </Row>
                </Group>
                <Group title={tr("groups.answers")}>
                  <Row title={tr("visualAnswers")} hint={tr("theModelAnswersWith")}>
                    <Switch checked={settings.visuals} onChange={(v) => set("visuals", v)} label={tr("letTheModelAnswer")} />
                  </Row>
                  <Row title={tr("runPython")} hint={tr("theModelWritesPython")}>
                    <Switch checked={settings.codeTool} onChange={(v) => set("codeTool", v)} label={tr("letTheModelRun")} />
                  </Row>
                  <Row title={tr("toolRoundsPerMessage", { value: settings.toolRounds ?? MAX_TOOL_ROUNDS })} hint={tr("howManyRoundsOf")}>
                    <input
                      type="range"
                      min={1}
                      max={MAX_TOOL_ROUNDS_LIMIT}
                      step={1}
                      value={settings.toolRounds ?? MAX_TOOL_ROUNDS}
                      onChange={(e) => set("toolRounds", Number(e.target.value))}
                      aria-label={tr("toolRoundsPerMessage2")}
                      className="w-full accent-[var(--accent)] sm:w-64"
                    />
                  </Row>
                </Group>
                {desktop && (
                  <Group title={tr("groups.computer")}>
                    {desktop && (
                      <Row title={tr("computerAccess")} hint={tr("theModelCanRun")}>
                        <Switch checked={settings.computerAccess} onChange={(v) => set("computerAccess", v)} label={tr("computerAccess")} />
                      </Row>
                    )}
                    {desktop && settings.computerAccess && <ScreenControlSettings />}
                    {desktop && <RememberedSettings />}
                  </Group>
                )}
              </>
            )}

            {section === "connectors" && <ConnectorsSettings desktop={desktop} inChats={settings.mcpInChats} setInChats={(v) => set("mcpInChats", v)} />}

            {section === "skills" && (
              <Group>
                <SkillsSettings settings={settings} set={set} />
              </Group>
            )}

            {section === "code" && desktop && (
              <Group>
                <CodeSettingsSection />
              </Group>
            )}
            {section === "code" && desktop && <EditorSetup />}

            {section === "memory" && (
              <Group>
                <MemorySettings
                  settings={settings}
                  set={set}
                  memories={props.memories}
                  projects={props.projects}
                  onAdd={props.onAddMemory}
                  onUpdate={props.onUpdateMemory}
                  onDelete={props.onDeleteMemory}
                  onClear={props.onClearMemories}
                  signedIn={!!props.accountSync && props.accountSync.status !== "off"}
                />
              </Group>
            )}

            {section === "knowledge" && <KnowledgeSettings knowledge={props.knowledge} signedIn={!!props.accountSync && props.accountSync.status !== "off"} />}

            {section === "voice" && (
              <Group>
                <Row title={tr("naturalVoice")} hint={tr("theNaturalVoiceKokoro")}>
                  <Switch checked={settings.naturalVoice} onChange={(v) => set("naturalVoice", v)} label={tr("naturalVoice")} />
                </Row>
                <Row title={tr("realtimeVoice")} hint={tr("withAModelFrom")}>
                  <Switch checked={!!settings.realtimeVoice} onChange={(v) => set("realtimeVoice", v)} label={tr("realtimeVoice")} />
                </Row>
                {settings.realtimeVoice && (
                  <>
                    <Row title={tr("realtimeVoiceSVoice")} hint={tr("theVoiceOpenaiS")}>
                      <select
                        value={settings.realtimeVoiceName || "marin"}
                        onChange={(e) => set("realtimeVoiceName", e.target.value)}
                        aria-label={tr("realtimeVoiceSVoice")}
                        className="max-w-44 rounded-lg border border-border bg-background px-2.5 py-2 text-sm capitalize outline-none focus:border-muted"
                      >
                        {REALTIME_VOICES.map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </Row>
                    <Row title={tr("realtimeModel")} hint={tr("realtimeModelHint", { model: REALTIME_MODEL })}>
                      <input
                        type="text"
                        value={settings.realtimeModel ?? ""}
                        placeholder={REALTIME_MODEL}
                        onChange={(e) => set("realtimeModel", e.target.value.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 100))}
                        aria-label={tr("realtimeModel")}
                        spellCheck={false}
                        className={`${input} sm:w-56`}
                      />
                    </Row>
                    <Row title={tr("realtimeTranscribeModel")} hint={tr("realtimeTranscribeModelHint", { model: TRANSCRIBE_MODEL })}>
                      <input
                        type="text"
                        value={settings.realtimeTranscribeModel ?? ""}
                        placeholder={TRANSCRIBE_MODEL}
                        onChange={(e) => set("realtimeTranscribeModel", e.target.value.replace(/[^A-Za-z0-9._:-]/g, "").slice(0, 100))}
                        aria-label={tr("realtimeTranscribeModel")}
                        spellCheck={false}
                        className={`${input} sm:w-56`}
                      />
                    </Row>
                  </>
                )}
                <Row title={tr("speechLanguage")} hint={tr("whatYouSpeakIn")}>
                  <select
                    value={settings.voiceLanguage || "auto"}
                    onChange={(e) => set("voiceLanguage", e.target.value)}
                    aria-label={tr("speechLanguage")}
                    className="max-w-44 rounded-lg border border-border bg-background px-2.5 py-2 text-sm outline-none focus:border-muted"
                  >
                    {SPEECH_LANGUAGES.map((code) => (
                      <option key={code} value={code}>
                        {code === "auto" ? tr("autoDetect") : languageLabel(code)}
                      </option>
                    ))}
                  </select>
                </Row>
              </Group>
            )}

            {isAccountSection(section) && <AccountSettings section={section} details={details} google={props.googleResult ?? null} />}

            {section === "about" && (
              <AboutSettings desktop={desktop} devices={props.signedIn ? (details.data?.sessions ?? null) : null} onDevices={() => setSection("devices")} />
            )}

            {section === "data" && (
              <>
                <GoogleNotice result={props.googleResult ?? null} />
                {props.features.signedIn && (
                  <Group title={tr("groups.account")}>
                    <AccountFeaturesRow features={props.features} onProviders={props.onRetryServer} />
                    {props.accountSync && props.accountSync.status !== "off" && <SyncRow sync={props.accountSync} />}
                  </Group>
                )}
                <PrivacyGroup desktop={desktop} onChange={(on) => set("analytics", on)} />
                <Group title={tr("groups.backups")}>
                  <Row title={tr("exportChats")} hint={tr("downloadAllSavedChats", { length: saved.length })}>
                    <button
                      type="button"
                      disabled={!saved.length}
                      onClick={() => downloadFile(`neuralgtr-chats-${new Date().toISOString().slice(0, 10)}.json`, backupJson(saved), "application/json")}
                      className={`${secondaryBtn} disabled:opacity-40`}
                    >
                      {tr("exportAllChats")}
                    </button>
                  </Row>
                  <Row title={tr("importChats")} hint={tr("bringChatsOverFrom")}>
                    <button type="button" onClick={() => fileInput.current?.click()} className={secondaryBtn}>
                      {tr("importChats2")}
                    </button>
                    <input
                      ref={fileInput}
                      type="file"
                      accept=".json,application/json"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (f) void importFile(f);
                      }}
                    />
                    {importMsg && (
                      <p role="status" className={`text-xs ${importMsg.ok ? "text-muted" : "text-danger"}`}>
                        {importMsg.text}
                      </p>
                    )}
                  </Row>
                  {props.signedIn && <ExportAccountRow />}
                </Group>
                <Group title={tr("groups.danger")} tone="danger">
                  <Row
                    title={tr("deleteAllChats")}
                    hint={props.accountSync && props.accountSync.status !== "off" ? tr("removesEveryChatFrom") : tr("removesEveryChatFrom2")}
                  >
                    {confirmClear ? (
                      <div className="flex gap-2">
                        <button type="button" onClick={() => setConfirmClear(false)} className="rounded-full px-4 py-2 text-sm hover:bg-hover">
                          {tr("cancel")}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            props.onClearAll();
                            onClose();
                          }}
                          className="rounded-full bg-danger px-4 py-2 text-sm font-medium text-white hover:opacity-90"
                        >
                          {tr("deleteAllChats")}
                        </button>
                      </div>
                    ) : (
                      <button type="button" onClick={() => setConfirmClear(true)} className={`${secondaryBtn} text-danger`}>
                        {tr("deleteAllChats2")}
                      </button>
                    )}
                  </Row>
                  {details.data && <DeleteAccountRow user={details.data.user} />}
                </Group>
              </>
            )}
          </div>
        </main>
    </div>
  );
}

/**
 * Where the user is, so the model can answer "weather tomorrow" or "near me" (lib/chat/context.ts).
 * Typed by hand, or found with Detect: the browser asks for the position, our server turns it
 * (rounded to about 1 km) into a city name with OpenStreetMap's geocoder, and only the name is kept.
 */
function LocationRow({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useTranslations("settings.page");
  const [draft, setDraft] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const commit = () => {
    if (draft !== null) onChange(draft.trim().slice(0, 120));
    setDraft(null);
  };
  const detect = () => {
    setBusy(true);
    setStatus(null);
    detectLocation()
      .then((place) => {
        onChange(place);
        setDraft(null);
      })
      .catch((e: Error) => setStatus(e.message))
      .finally(() => setBusy(false));
  };
  return (
    <Row
      title={t("yourLocation")}
      hint={
        <>
          {t("forQuestionsAboutWeather")} {status && <span className="text-foreground">{status}</span>}
        </>
      }
      stack
    >
      <div className="flex flex-col gap-1.5 sm:max-w-md">
        <div className="flex gap-2">
          <input
            value={draft ?? value}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === "Enter" && commit()}
            placeholder={t("cityCountry")}
            aria-label={t("yourLocation")}
            maxLength={120}
            className={input}
          />
          <button type="button" onClick={detect} disabled={busy} className={secondaryBtn}>
            {busy ? t("detecting") : t("detect")}
          </button>
          {value && (
            <button type="button" onClick={() => (onChange(""), setDraft(null))} className={secondaryBtn}>
              {t("clear")}
            </button>
          )}
        </div>
        <p className="text-xs text-muted">
          {t.rich("detectLooksUpThe", {
            link: (chunks) => (
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline underline-offset-2">
                {chunks}
              </a>
            ),
          })}
        </p>
      </div>
    </Row>
  );
}

/**
 * Settings → Your data → Privacy: the analytics switch for this browser (docs/product/analytics.md#turning-it-off). The
 * choice is saved in the synced settings too, so turning it off here turns it off on the person's other devices.
 */
function PrivacyGroup({ desktop, onChange }: { desktop: boolean; onChange: (on: boolean) => void }) {
  const tr = useTranslations("settings.page");
  const choice = useAnalyticsChoice(onChange);
  return (
    <Group title={tr("groups.privacy")}>
      <Row
        title={tr("analytics")}
        hint={
          <>
            {desktop ? tr("analyticsDesktop") : tr("analyticsHint")}
            {(choice.gpc || choice.failed) && (
              <span role="status" className={`mt-1 block ${choice.failed ? "text-danger" : ""}`}>
                {choice.gpc ? tr("analyticsGpc") : tr("analyticsFailed")}
              </span>
            )}
          </>
        }
      >
        <Switch
          checked={choice.on && !choice.gpc}
          onChange={(v) => {
            if (!choice.gpc && !choice.busy) choice.set(v);
          }}
          label={tr("analytics")}
        />
      </Row>
    </Group>
  );
}

/**
 * Settings → Your data, signed in: what goes through the account in this app or browser, each with its own switch
 * (lib/accounts/features.ts; docs/product/accounts.md#through-your-account).
 */
function AccountFeaturesRow({ features, onProviders }: { features: AccountFeaturesControl; onProviders: () => void }) {
  const t = useTranslations("settings.page");
  const change = async (id: AccountFeature, on: boolean) => {
    if (features.busy) return;
    await features.set(id, on);
    // The account's models come or go with this one: read the list again.
    if (id === "providers") onProviders();
  };
  return (
    <Row stack title={t("throughYourAccount")} hint={features.where === "app" ? t("signedInToThese", { host: features.host }) : t("inThisBrowserThese", { host: features.host })}>
      <div className="flex flex-col gap-3">
        {ACCOUNT_FEATURES.map((id) => (
          <div key={id} className="flex items-center justify-between gap-6">
            <div className="min-w-0">
              <p className="text-sm">{t("accountFeature", { id })}</p>
              <p className="text-xs leading-5 text-muted">{t("accountFeatureHint", { id })}</p>
            </div>
            <Switch checked={!features.off(id)} onChange={(on) => void change(id, on)} label={t("accountFeature", { id })} />
          </div>
        ))}
        {features.error && (
          <p role="alert" className="text-xs text-danger">
            {features.error}
          </p>
        )}
      </div>
    </Row>
  );
}

/** Settings → Your data: where account sync stands, and a button to sync now. */
function SyncRow({ sync }: { sync: AccountSync }) {
  const t = useTranslations("settings.page");
  const format = useFormatter();
  const bytes = sync.usage?.bytes ?? 0;
  const mb = sync.usage ? (bytes < 1024 * 1024 ? format.number(Math.max(1, Math.round(bytes / 1024)), { style: "unit", unit: "kilobyte" }) : format.number(bytes / 1024 / 1024, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 })) : null;
  const state =
    sync.status === "syncing"
      ? t("sync.syncing")
      : sync.status === "error"
        ? t("sync.failed", { error: sync.error ?? "" })
        : sync.lastSyncedAt
          ? mb
            ? t("sync.syncedWithSize", { ago: ago(sync.lastSyncedAt), items: sync.usage!.items, size: mb })
            : t("sync.synced", { ago: ago(sync.lastSyncedAt) })
          : t("sync.never");
  return (
    <Row title={t("accountSync")} hint={t("yourChatsProjectsMemories", { state, tooBig: sync.tooBig ?? 0 })}>
      <button type="button" onClick={() => void sync.syncNow()} disabled={sync.status === "syncing"} className={`${secondaryBtn} disabled:opacity-40`}>
        {t("syncNow")}
      </button>
    </Row>
  );
}

/** Shown when a team's managed policy is in force (desktop app, docs/product/code.md#managed-policy): what it fixes. */
function ManagedPolicyRow() {
  const t = useTranslations("settings.page");
  const { policy, path } = useManagedPolicy();
  const format = useFormatter();
  if (!policy) return null;
  const lines = policy.error
    ? [policy.error]
    : [
        policy.modes && t("policy.modes", { list: format.list(policy.modes, { type: "unit" }) }),
        policy.sandbox === "required" && t("policy.sandbox"),
        policy.commands.deny.length > 0 && t("policy.denied", { list: format.list(policy.commands.deny, { type: "unit" }) }),
        policy.commands.allow.length > 0 && t("policy.allowed", { list: format.list(policy.commands.allow, { type: "unit" }) }),
        policy.tools.deny.length > 0 && t("policy.tools", { list: format.list(policy.tools.deny, { type: "unit" }) }),
        policy.providers.allow &&
          t("policy.providers", { list: policy.providers.allow.length ? format.list(policy.providers.allow, { type: "unit" }) : t("policy.none") }),
        policy.providers.endpoints &&
          t("policy.endpoints", { list: policy.providers.endpoints.length ? format.list(policy.providers.endpoints, { type: "unit" }) : t("policy.none") }),
        policy.rules.length > 0 && t("policy.rules", { list: policy.rules.join("; ") }),
      ].filter((l): l is string => !!l);
  // Team settings from a URL (docs/product/code.md#team-settings-from-a-url): where they come from and how fresh.
  const remote = policy.remote;
  if (remote)
    lines.push(
      remote.note ??
        (remote.fetched
          ? t("policy.fetched", { url: remote.url, when: format.dateTime(new Date(remote.fetched), { dateStyle: "medium", timeStyle: "short" }) })
          : t("policy.from", { url: remote.url })),
    );
  return (
    <Group>
      <Row title={t("managedByYourOrganization")} hint={<>{t("theseSettingsComeFrom", { path })}</>} stack>
        <ul className={`flex list-disc flex-col gap-1 pl-5 text-sm break-words ${policy.error ? "text-danger" : "text-muted"}`}>
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </Row>
    </Group>
  );
}
