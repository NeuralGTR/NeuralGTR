"use client";

import { useTranslations } from "next-intl";
import dynamic from "next/dynamic";
import { chatWindow } from "@/lib/chat/api-client";
import { imageDescriber } from "@/lib/chat/image-describe";
import { Activity, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";

import {
  BulbIcon,
  EditIcon,
  FolderIcon,
  HeartIcon,
  IncognitoIcon,
  LogoMark,
  MoreIcon,
  PlusIcon,
  SaveIcon,
  ShuffleIcon,
  ShareIcon,
  SidebarIcon,
  SparkleIcon,
  TerminalIcon,
  UsersIcon,
} from "@/components/ui/icons";
import { ReportDialog } from "@/components/share/report-dialog";
import { ProjectShareDialog } from "@/components/share/project-share-dialog";
import { ShareDialog } from "@/components/share/share-dialog";
import { AccountMenu, SignupNudge } from "@/components/account/account-menu";
import { NUDGE_KEY, NUDGE_NEVER, nudgeAfterSend, nudgeLater } from "@/lib/accounts/client";
import { settingsLink, withoutSettingsLink, type GoogleResult } from "@/lib/accounts/settings-link";
import { analyticsBlocked, setAnalyticsChoice } from "@/lib/analytics/client";
import { estimateTokens } from "@/lib/chat/attachments";
import { contextUsage } from "@/lib/chat/context-usage";
import { chatUsage, spendState } from "@/lib/chat/chat-usage";
import { useLocalModels } from "@/hooks/use-local-models";
import { ModelSwitchNote } from "@/components/chat/model-switch-note";
import { modelSwitch } from "@/lib/chat/model-switch";
import { useReadAhead } from "@/hooks/use-read-ahead";
import { useRemoteOffer } from "@/hooks/use-remote-offer";
import { chooseModel } from "@/lib/models/model-choice";
import { closeWindow, isCodeWindow, windowStart } from "@/lib/desktop/app-windows";
import { useDesktopCommands, useIsDesktopApp } from "@/lib/desktop/desktop-app";
import { activePreset, pickModel, pickPreset } from "@/lib/models/presets";
import { externalModelId } from "@/lib/models/providers";
import { identityBlock } from "@/lib/models/identity";
import { isAnywhereModel, waitLabel } from "@/lib/models/anywhere";
import { modelTitle } from "@/lib/models/model-strengths";
import { schedulesOffered } from "@/lib/schedules/schedules-machine";
import { canvasTitle, takeCanvasRequest, useCanvasRequest, withVersion } from "@/lib/chat/canvas";
import { onChoice } from "@/lib/visuals/choices";
import { conversationToMarkdown, downloadFile, fileSlug } from "@/lib/chat/chat-export";
import { markSeen, normalizeSeen, type TipId } from "@/lib/feature-tips";
import { LOCATION_ASK_KEY, LOCATION_SKIP_KEY, shouldAskLocation } from "@/lib/chat/location";
import { closePreview, usePreview } from "@/lib/visuals/preview";
import { useAccount } from "@/hooks/use-account";
import { useAccountFeatures } from "@/hooks/use-account-features";
import { useWhatsNew } from "@/hooks/use-whats-new";
import { useChat } from "@/hooks/use-chat";
import { useIsClient } from "@/hooks/use-is-client";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useMenuShortcuts, useShortcutKeys, useShortcuts } from "@/hooks/use-shortcuts";
import { useTheme } from "@/hooks/use-theme";
import { useVoiceMode } from "@/hooks/use-voice-mode";
import { useRealtimeVoice } from "@/hooks/use-realtime-voice";
import { REALTIME_MODEL, REALTIME_VOICES, type RealtimeVoice } from "@/lib/voice/realtime-request";
import type { Conversation, Project, SpendLimits } from "@/types/chat";

import { ActionMenu } from "./action-menu";
import { DonateDialog } from "./donate-dialog";
import { RunningModels } from "./running-models";
import { McpFormDialog } from "./mcp-form-dialog";
import type { CodeOpen } from "@/components/code/code-workspace";
import { useCodeHandoff, type HandoffStart } from "@/hooks/use-code-handoff";
import { useTerminalHandoff } from "@/hooks/use-terminal-handoff";
import { requestHandoff } from "@/lib/agent/handoff";
import { basesFor } from "@/lib/knowledge/knowledge";
import { uuid } from "@/lib/secure-context";
import { ScreenSetupDialog } from "./screen-setup-dialog";
import { Composer } from "./composer";
import { FeatureTips } from "./feature-tips";
import { LocationPrompt } from "./location-prompt";
import { MessageList } from "./message-list";
import { ModelPicker } from "./model-picker";
import { PreviewPanel } from "./preview-panel";
import { KnowledgePicker } from "./knowledge-picker";
import { ProjectDialog } from "./project-dialog";
import { projectChats, projectForCode, workspaceContext } from "@/lib/chat/projects";
import { useLinkedWorkspaces } from "@/hooks/use-linked-workspaces";
import { ProjectHeader, ProjectPanels, type PeopleAccess } from "./project-home";
import { SearchDialog } from "./search-dialog";
import type { ModelsTab } from "./models-settings";
import type { SettingsSection } from "./settings-page";
import { Sidebar } from "./sidebar";
import { useChatSkills } from "@/hooks/use-chat-skills";
import { CODE_NEW_EVENT, CODE_SEARCH_EVENT } from "@/components/code/code-events";
import { ElsewhereFrame } from "@/components/code/elsewhere";
import { desktopBridge, onDesktopEvent, useCodeBridge, useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import { UpdateBanner } from "./update-banner";
import { SETUP_KEY, WelcomeDialog, WELCOME_KEY, type Route } from "./welcome-dialog";

/*
 * Parts that aren't on screen when the chat opens load after it, in their own script, so the chat is ready sooner
 * (docs/product/web.md#loading-speed). Settings and Schedules stay mounted (closed) as before and load right after the
 * page; Code, voice mode and the canvas load when they're shown.
 */
const CodeWindow = dynamic(() => import("@/components/code/code-window").then((m) => m.CodeWindow), { ssr: false });
const SettingsPage = dynamic(() => import("./settings-page").then((m) => m.SettingsPage), { ssr: false });
const SchedulesDialog = dynamic(() => import("./schedules-dialog").then((m) => m.SchedulesDialog), { ssr: false });
const VoiceMode = dynamic(() => import("./voice-mode").then((m) => m.VoiceMode), { ssr: false });
const HandoffDialog = dynamic(() => import("./handoff-dialog").then((m) => m.HandoffDialog), { ssr: false });
const TerminalHandoffDialog = dynamic(() => import("./terminal-handoff-dialog").then((m) => m.TerminalHandoffDialog), { ssr: false });
const WhatsNewDialog = dynamic(() => import("./whats-new-dialog").then((m) => m.WhatsNewDialog), { ssr: false });
const CanvasPanel = dynamic(() => import("./canvas-panel").then((m) => m.CanvasPanel), { ssr: false });
const codeLoading = () => <div className="flex-1 bg-background" />;
const CodePage = dynamic(() => import("@/components/code/code-page").then((m) => m.CodePage), { ssr: false, loading: codeLoading });
const CodeWorkspace = dynamic(() => import("@/components/code/code-workspace").then((m) => m.CodeWorkspace), { ssr: false, loading: codeLoading });
const RemoteCode = dynamic(() => import("@/components/code/remote-code").then((m) => m.RemoteCode), { ssr: false, loading: codeLoading });
const SyncedCode = dynamic(() => import("@/components/code/synced-code").then((m) => m.SyncedCode), { ssr: false, loading: codeLoading });

const SIDEBAR_KEY = "neuralgtr.sidebar";

const SUGGESTIONS = [
  { id: "explain", icon: BulbIcon },
  { id: "code", icon: TerminalIcon },
  { id: "ideas", icon: SparkleIcon },
  { id: "surprise", icon: ShuffleIcon },
] as const;

/** The part of the day the greeting names. */
function dayPart(): "morning" | "afternoon" | "evening" {
  const h = new Date().getHours();
  return h < 5 ? "evening" : h < 12 ? "morning" : h < 18 ? "afternoon" : "evening";
}

/**
 * Chats ↔ Code without a cut. Both views stay mounted once opened (React `Activity`), so a switch never reloads Code
 * or loses a chat's place; the browser then animates only what changes (a view transition): the main column and the
 * sidebar's list slide a little toward where you're going and fade, and the rest of the window holds still (globals.css). flushSync renders the new view inside the transition's callback, so its
 * snapshot is the new view. Without the API (older browsers) or with reduced motion, the view just changes.
 */
function switchView(current: AppView, next: AppView, set: (v: AppView) => void) {
  // Only a real switch slides: opening a chat or a project while chats are open calls this too.
  const smooth =
    current !== next && typeof document.startViewTransition === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!smooth) return set(next);
  document.documentElement.dataset.viewSwitch = next;
  const t = document.startViewTransition(() => flushSync(() => set(next)));
  void t.finished.finally(() => delete document.documentElement.dataset.viewSwitch);
}

export function ChatApp({ initialView = "chat" }: { initialView?: AppView } = {}) {
  const t = useTranslations("chat.chatApp");
  // Chat state lives in localStorage, so render only in the browser.
  const isClient = useIsClient();
  return isClient ? (
    // A window with Code sessions only never loads the chats: one page keeps them (docs/product/desktop.md#windows).
    isCodeWindow() ? <CodeWindow /> : <ChatView initialView={initialView} />
  ) : (
    // While the app starts: the mark, fading in only if starting takes a moment (no flash on fast loads).
    <div className="flex h-dvh items-center justify-center bg-background text-foreground" aria-busy="true" aria-label={t("loadingNeuralgtr")}>
      <span className="app-splash flex h-12 w-12 items-center justify-center rounded-2xl bg-foreground text-background">
        <LogoMark size={24} />
      </span>
    </div>
  );
}

/** The welcome's key: the desktop app asks where chats run (its own key), a browser shows the welcome. */
const welcomeKey = () => (desktopBridge() ? SETUP_KEY : WELCOME_KEY);

function loadWelcome(): boolean {
  try {
    return window.localStorage.getItem(welcomeKey()) === null;
  } catch {
    return false;
  }
}

function loadSidebarOpen(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_KEY) !== "closed";
  } catch {
    return true;
  }
}

const iconBtn =
  "flex h-9 w-9 items-center justify-center rounded-full text-muted transition-colors hover:bg-hover hover:text-foreground";

type AppView = "chat" | "code";

const viewOf = (path: string): AppView => (path === "/app/code" || path.startsWith("/app/code/") ? "code" : "chat");

function ChatView({ initialView }: { initialView: AppView }) {
  const t = useTranslations("chat.chatApp");
  // Chats and Code share this shell: switching keeps the sidebar (its width, account, Donate, Settings) and only
  // swaps the middle of the sidebar and the main column. The address follows (/app or /app/code) without a page load.
  const [view, setViewState] = useState<AppView>(initialView);
  // Code mounts the first time it's opened and then stays, hidden while chats are open.
  const [codeOpened, setCodeOpened] = useState(initialView === "code");
  const setView = useCallback((next: AppView) => {
    if (next === "code") setCodeOpened(true);
    setViewState(next);
  }, []);
  const [codeSlot, setCodeSlot] = useState<HTMLElement | null>(null);
  const bridge = useDesktopBridge();
  // Code's workspace runs here in the desktop app, or in a browser connected to a paired computer (docs/product/remote.md).
  const codeHere = useCodeBridge();
  const { on: remoteOn, served } = useRemoteOffer(bridge);
  const onlyCode = served !== null;
  const goView = useCallback((next: AppView) => {
    // `ngtr serve` serves Code alone: there are no chats to go to (docs/product/remote.md#a-server-ngtr-serve).
    if (onlyCode && next === "chat") return;
    switchView(view, next, setView);
    const path = next === "code" ? "/app/code" : "/app";
    if (window.location.pathname !== path) window.history.pushState(null, "", path);
  }, [setView, view, onlyCode]);
  useEffect(() => {
    const onPop = () => switchView(view, viewOf(window.location.pathname), setView);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [setView, view]);
  useEffect(() => {
    // Switching views loads no page, so the tab title has to follow both ways (app/app/code/page.tsx sets the first one).
    document.title = view === "code" ? "Code · NeuralGTR" : "NeuralGTR";
  }, [view]);
  useEffect(() => {
    // Code's script loads once the page is idle, so the first switch shows Code at once instead of a blank column.
    // It stays out of the first load (docs/product/web.md#loading-speed).
    if (codeOpened) return;
    const load = () =>
      void (bridge
        ? import("@/components/code/code-workspace")
        : remoteOn
          ? import("@/components/code/remote-code")
          : import("@/components/code/code-page"));
    if (typeof window.requestIdleCallback !== "function") {
      const id = window.setTimeout(load, 2000);
      return () => window.clearTimeout(id);
    }
    const id = window.requestIdleCallback(load, { timeout: 5000 });
    return () => window.cancelIdleCallback(id);
  }, [codeOpened, bridge, remoteOn]);
  const account = useAccount();
  // Each can be turned off for this app or browser (Settings → Your data).
  const features = useAccountFeatures(account.info, account.refresh);
  const sharingOn = !!account.info && account.info.mode !== "off" && !features.off("sharing");
  const user = account.info?.user ?? null;
  const { refresh: refreshAccount } = account;
  const me = useMemo(() => (user ? { id: user.id, name: user.name || user.email.split("@")[0] } : null), [user]);
  // Projects shared with other accounts (docs/product/sharing.md#shared-projects), where the account server offers them.
  const sharedProjectsOn = !!account.info && account.info.mode !== "off" && !features.off("sharing") && account.info.sharedProjects === true;
  const chat = useChat(me, { sharedProjects: sharedProjectsOn, off: features.off });
  // Analytics turned off on another device (the synced setting) turns them off in this browser too, never on.
  useEffect(() => {
    if (chat.settings.analytics === false && !analyticsBlocked()) void setAnalyticsChoice(false);
  }, [chat.settings.analytics]);
  // The desktop app signed in with sync on: this computer's Code sessions go to the account (docs/product/sync.md#code-sessions).
  const syncCode = bridge && !!me && !features.off("sync");
  useEffect(() => {
    if (!syncCode) return;
    let stop: (() => void) | null = null;
    let left = false;
    void import("@/lib/agent/session-sync").then((m) => {
      if (!left) stop = m.syncOwnCodeSessions();
    });
    return () => {
      left = true;
      stop?.();
    };
  }, [syncCode]);
  // Sharing (docs/product/sharing.md): which chat the share dialog is for, and what is being reported.
  const [shareFor, setShareFor] = useState<string | null>(null);
  const [shareProject, setShareProject] = useState<string | null>(null);
  const [reportFor, setReportFor] = useState<{ chatId?: string; messageId?: string } | null>(null);
  // Guests are offered (never required) an account every few messages (docs/product/accounts.md#guests-and-the-sign-up-prompt).
  const [nudge, setNudge] = useState(false);
  const promptEvery = account.info && !account.info.user ? account.info.signupPromptEvery : 0;
  const { send: chatSend } = chat;
  // A message that needs the user's place ("near me", "weather tomorrow") while none is set
  // waits here until they share one, type one or send it without (lib/chat/location.ts).
  const [awaitingPlace, setAwaitingPlace] = useState<Parameters<typeof chatSend> | null>(null);
  const send = useCallback(
    (...args: Parameters<typeof chatSend>) => {
      if (promptEvery > 0) {
        try {
          const r = nudgeAfterSend(window.localStorage.getItem(NUDGE_KEY), promptEvery);
          window.localStorage.setItem(NUDGE_KEY, r.stored);
          if (r.show) setNudge(true);
        } catch {
          // Storage blocked: no prompt, chatting works as always.
        }
      }
      return chatSend(...args);
    },
    [chatSend, promptEvery],
  );
  // Typed messages and suggestions (voice mode doesn't stop to ask: it uses `send`).
  const sendOrAsk = (text: string, attachments: Parameters<typeof chatSend>[1] = []) => {
    if (!shouldAskLocation(chat.settings.location, text)) return void send(text, attachments);
    // A message already waiting goes first, as it is: only the newest one waits.
    if (awaitingPlace) void send(...awaitingPlace);
    setAwaitingPlace([text, attachments]);
  };
  // send reads the settings it was made with, so the waiting message goes out after the render
  // that has the new location in them.
  const placedRef = useRef<Parameters<typeof chatSend> | null>(null);
  const sendWithPlace = (location: string) => {
    placedRef.current = awaitingPlace;
    setAwaitingPlace(null);
    chat.setSettings((s) => ({ ...s, location }));
  };
  useEffect(() => {
    const waiting = placedRef.current;
    if (!waiting || !chat.settings.location) return;
    placedRef.current = null;
    void send(...waiting);
  }, [chat.settings.location, send]);
  const sendWithoutPlace = (never: boolean) => {
    try {
      if (never) window.localStorage.setItem(LOCATION_ASK_KEY, "never");
      else window.sessionStorage.setItem(LOCATION_SKIP_KEY, "1");
    } catch {
      // Storage blocked: the next such message asks again.
    }
    if (awaitingPlace) void send(...awaitingPlace);
    setAwaitingPlace(null);
  };
  // Maybe later (and opening sign-in) waits a few rounds; No thanks never asks again in this browser.
  const dismissNudge = useCallback(
    (never: boolean) => {
      setNudge(false);
      try {
        window.localStorage.setItem(NUDGE_KEY, never ? NUDGE_NEVER : nudgeLater(promptEvery));
      } catch {}
    },
    [promptEvery],
  );
  const { theme, setTheme, custom: customTheme, setCustom: setCustomTheme } = useTheme();
  // Desktop: a persistent, collapsible column. Mobile: an overlay drawer, closed by default.
  const [desktopOpen, setDesktopOpen] = useState(loadSidebarOpen);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The section Settings opens on (the model menu's Add buttons open Models, on its local or providers tab).
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [modelsTab, setModelsTab] = useState<ModelsTab | undefined>(undefined);
  const [knowledgeOpen, setKnowledgeOpen] = useState(false);
  const [googleResult, setGoogleResult] = useState<GoogleResult | null>(null);
  const openSettings = useCallback((section: SettingsSection = "general", tab?: ModelsTab) => {
    setSettingsSection(section);
    setModelsTab(tab);
    setSettingsOpen(true);
  }, []);
  // An address that asks for one of the account's sections (`/account` in an email, the way back from Google): opened
  // once it is known who is signed in, then taken out of the address.
  const session = account.info;
  useEffect(() => {
    const link = session && settingsLink(window.location.search);
    if (!link) return;
    if (!session.user && session.mode !== "off" && !desktopBridge()) {
      window.location.replace(`/login?next=${encodeURIComponent(`/account?section=${link.section}`)}`);
      return;
    }
    window.history.replaceState(window.history.state, "", withoutSettingsLink(window.location.href));
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGoogleResult(link.google);
    openSettings(link.section);
  }, [session, openSettings]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [schedulesOpen, setSchedulesOpen] = useState(false);
  const shortcuts = useShortcuts();
  useMenuShortcuts();
  const [projectOpen, setProjectOpen] = useState<Project | "new" | null>(null);
  // A chat that goes into the project being made (dropped on "new project", or its menu's New project…).
  const [projectChat, setProjectChat] = useState<string | null>(null);
  const [donateOpen, setDonateOpen] = useState(false);
  // First visit on this device: the welcome (docs/product/web.md#welcome), before any tips.
  const [welcomeOpen, setWelcomeOpen] = useState(loadWelcome);
  const closeWelcome = useCallback(() => {
    setWelcomeOpen(false);
    try {
      window.localStorage.setItem(welcomeKey(), "1");
    } catch {}
  }, []);
  const isDesktop = useMediaQuery("(min-width: 768px)");
  // Phones get their own header: the model is its title, the rest sits in a More menu (docs/product/web.md#phones).
  const isPhone = useMediaQuery("(max-width: 639px)");
  const prefersDark = useMediaQuery("(prefers-color-scheme: dark)");
  const sidebarVisible = isDesktop ? desktopOpen : mobileOpen;

  const toggleDesktop = useCallback((open: boolean) => {
    setDesktopOpen(open);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, open ? "open" : "closed");
    } catch {
      // Storage blocked: the choice lasts for this visit only.
    }
  }, []);

  // A chat's task moved into a new Code session (docs/product/web.md#continue-in-code): the dialog's driver, and the
  // session the Code workspace starts once it opens.
  const [handoffStart, setHandoffStart] = useState<HandoffStart | null>(null);
  // A Code session a project's page opened, or a new one in its linked folder (docs/product/web.md#projects).
  const [codeOpen, setCodeOpen] = useState<CodeOpen | null>(null);
  const onHandoffStart = useCallback(
    (s: HandoffStart) => {
      setHandoffStart(s);
      goView("code");
    },
    [goView],
  );
  const handoff = useCodeHandoff(!!bridge, onHandoffStart);
  // Outside the desktop app, a chat signed in to the account continues in ngtr (docs/product/web.md#continue-in-code).
  const terminalHandoff = useTerminalHandoff(!bridge && !!user && account.info?.mode !== "off");
  const codeWorkspace = (
    <CodeWorkspace
      handoff={handoffStart}
      onHandoffTaken={(key) => setHandoffStart((h) => (h?.key === key ? null : h))}
      open={codeOpen}
      shell={{
        navSlot: codeSlot,
        // In a browser only: the desktop app can't reach the cloud computer's link yet (docs/product/cloud-coding.md#whats-left).
        cloud: !bridge && account.info?.cloudCoding === true,
        sidebarOpen: sidebarVisible,
        openSidebar: () => (isDesktop ? toggleDesktop(true) : setMobileOpen(true)),
        closeOnPhone: () => setMobileOpen(false),
        modEnter: chat.settings.sendKey === "mod-enter",
        onConnect: (where) => openSettings("models", where),
        onBrowserSettings: bridge ? () => openSettings("browser") : undefined,
        customModels: chat.settings.customModels,
        onCustomModel: (model) => chat.setSettings((s) => ({ ...s, customModels: [...s.customModels.filter((id) => id !== model), model].slice(-50) })),
        modelOptions: chat.settings.modelOptions,
        workspace: (computer, codeProject) => {
          const p = projectForCode(chat.projects, computer, codeProject);
          return p ? workspaceContext(p, chat.memories) : undefined;
        },
      }}
    />
  );
  const codeFrame = (content: ReactNode) => (
    <main className="flex min-w-0 flex-1 flex-col overflow-y-auto bg-background" inert={!isDesktop && mobileOpen}>
      <header data-titlebar="main" data-sidebar-closed={desktopOpen ? undefined : ""} className="flex h-16 shrink-0 items-center px-3 sm:px-4">
        <button type="button" onClick={() => setMobileOpen(true)} aria-label={t("openSidebar")} className={`${iconBtn} md:hidden`}>
          <SidebarIcon />
        </button>
        {!desktopOpen && (
          <button
            type="button"
            onClick={() => toggleDesktop(true)}
            aria-label={t("openSidebar")}
            title={t("openSidebarB", { keys: shortcuts.text("sidebar") })}
            className={`${iconBtn} hidden md:flex`}
          >
            <SidebarIcon />
          </button>
        )}
      </header>
      {content}
    </main>
  );
  const { newChat } = chat;
  // Code in this shell (desktop app): ⌘O / ⌘K and the File menu's New and Search go to Code's sessions.
  const inCode = view === "code" && (codeHere || onlyCode);
  /** A project's page: a blank chat in it (docs/product/web.md#projects). */
  const openProject = (id: string) => {
    goView("chat");
    chat.newChat(id);
    setMobileOpen(false);
  };
  const startNew = useCallback(() => {
    goView("chat");
    newChat();
    setMobileOpen(false);
  }, [newChat, goView]);

  const { stop, isStreaming, isPrivate, setPrivate } = chat;
  const togglePrivate = useCallback(() => {
    setPrivate(!isPrivate);
    setMobileOpen(false);
  }, [setPrivate, isPrivate]);
  // The app's shortcuts, with the keys the user gave them (lib/shortcuts.ts).
  useShortcutKeys({
    // In Code, New and Search act on Code sessions (components/code/code-workspace.tsx), not chats.
    newChat: () => (inCode ? void window.dispatchEvent(new Event(CODE_NEW_EVENT)) : startNew()),
    privateChat: togglePrivate,
    searchChats: () => {
      if (inCode) return void window.dispatchEvent(new Event(CODE_SEARCH_EVENT));
      setMobileOpen(false);
      setSettingsOpen(false);
      setSearchOpen((v) => !v);
    },
    shortcuts: () => {
      setSearchOpen(false);
      openSettings("shortcuts");
    },
    sidebar: () => (isDesktop ? toggleDesktop(!desktopOpen) : setMobileOpen((v) => !v)),
    // In Code it closes a session tab (components/code/code-workspace.tsx); here, the window.
    closeTab: () => (view === "code" || !bridge ? false : closeWindow()),
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (mobileOpen) setMobileOpen(false);
      // Esc stops the reply, unless it is closing a dialog, menu or edit box first.
      else if (isStreaming && !e.defaultPrevented && !document.querySelector("dialog[open]")) stop();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen, stop, isStreaming]);

  // The desktop app's native menus (File -> New Chat, View -> Toggle Sidebar, ...; lib/desktop/desktop-app.ts).
  const isDesktopApp = useIsDesktopApp();
  const whatsNew = useWhatsNew();
  useLinkedWorkspaces(chat.projects, chat.memories, isDesktopApp);
  useLocalModels(
    "chat",
    chat.settings.model,
    // The chosen local model was deleted: the chat picks another, as on a first visit.
    () => chat.setSettings((s) => ({ ...s, model: chooseModel(chat.models, "", false) })),
  );
  useReadAhead(!inCode && !isStreaming, chat.settings.model, chat.models.find((m) => m.id === chat.settings.model)?.provider?.label, chat.readChatAhead);
  const desktopCommands = useMemo(
    () => ({
      "new-chat": () => (inCode ? window.dispatchEvent(new Event(CODE_NEW_EVENT)) : startNew()),
      "private-chat": togglePrivate,
      search: () => (inCode ? window.dispatchEvent(new Event(CODE_SEARCH_EVENT)) : setSearchOpen(true)),
      settings: () => openSettings(),
      about: () => openSettings("about"),
      // A notification about a better local model (desktop/src/local-catalog.ts).
      "local-models": () => openSettings("models", "local"),
      shortcuts: () => openSettings("shortcuts"),
      "browser-settings": () => openSettings("browser"),
      code: () => goView("code"),
      ...(view === "code" ? {} : { "close-tab": closeWindow }),
      "toggle-sidebar": () => (isDesktop ? toggleDesktop(!desktopOpen) : setMobileOpen((v) => !v)),
    }),
    [startNew, togglePrivate, openSettings, isDesktop, toggleDesktop, desktopOpen, goView, inCode, view],
  );
  useDesktopCommands(desktopCommands);
  // Asked for in another window, by a notification or while this page loaded (docs/product/desktop.md#windows).
  const showSession = useEffectEvent((id: unknown) => {
    if (typeof id !== "string") return;
    setCodeOpen({ key: uuid(), sessionId: id });
    goView("code");
  });
  useEffect(() => {
    const off = onDesktopEvent("windows:open-session", (id) => showSession(id));
    void windowStart().then((s) => {
      s?.commands.forEach((c) => window.dispatchEvent(new Event(`neuralgtr:${c}`)));
      s?.sessions.forEach((id) => showSession(id));
    });
    return off;
  }, []);

  // "Open in canvas" from a code block or reply: the canvas takes the new content and
  // keeps what it had as a version (Undo brings it back).
  const canvasRequest = useCanvasRequest();
  const { setCanvas } = chat;
  useEffect(() => {
    const r = canvasRequest && takeCanvasRequest();
    if (!r) return;
    closePreview();
    setCanvas((c) =>
      c ? { ...withVersion(c, r.content), title: r.title, language: r.language, open: true } : { ...r, versions: [], open: true },
    );
  }, [canvasRequest, setCanvas]);
  // An answer picked in a reply's ```choices question goes out as the user's message.
  const sendOrAskRef = useRef(sendOrAsk);
  useEffect(() => {
    sendOrAskRef.current = sendOrAsk;
  });
  useEffect(() => onChoice((text) => sendOrAskRef.current(text)), []);
  const preview = usePreview();
  const toggleCanvas = () => {
    closePreview();
    setCanvas((c) => (c ? { ...c, open: !c.open || !!preview } : { title: t("untitled"), language: "markdown", content: "", versions: [], open: true }));
  };

  // Voice mode speaks the reply while it is still being written (docs/product/web.md#voice-mode).
  const streamingReply = chat.isStreaming ? chat.active?.messages.findLast((m) => m.role === "assistant") : undefined;
  const liveId = streamingReply?.id;
  const liveContent = streamingReply?.content;
  const live = useMemo(() => (liveId !== undefined ? { id: liveId, content: liveContent ?? "" } : null), [liveId, liveContent]);
  const activeMessages = chat.active?.messages;
  const pipelineVoice = useVoiceMode({
    send,
    live,
    stopReply: chat.stop,
    naturalVoice: chat.settings.naturalVoice,
    language: chat.settings.voiceLanguage || "auto",
    model: chat.settings.model,
    history: () => activeMessages ?? [],
  });
  // Realtime voice (docs/product/web.md#realtime-voice): speech to speech on the chat's OpenAI connection when it's on.
  const voiceModel = chat.models.find((m) => m.id === chat.settings.model);
  const realtimeOn = chat.settings.realtimeVoice && voiceModel?.provider?.kind === "openai";
  const realtime = useRealtimeVoice({
    model: chat.settings.model,
    voice: (REALTIME_VOICES as readonly string[]).includes(chat.settings.realtimeVoiceName) ? (chat.settings.realtimeVoiceName as RealtimeVoice) : "marin",
    realtimeModel: chat.settings.realtimeModel ?? "",
    transcribeModel: chat.settings.realtimeTranscribeModel ?? "",
    language: chat.settings.voiceLanguage || "auto",
    instructions: () =>
      [
        voiceModel?.provider ? identityBlock({ id: externalModelId(voiceModel.provider.id, chat.settings.realtimeModel || REALTIME_MODEL), provider: voiceModel.provider }, "chat", desktopBridge() ? "desktop" : "web") : "",
        "The user is talking to you by voice and hears your replies spoken: answer the way you'd talk, briefly, with no Markdown, lists or links read out.",
        chat.settings.systemPrompt.trim() ? `The user's own instructions:\n${chat.settings.systemPrompt.trim()}` : "",
        activeMessages?.length
          ? `The chat so far (most recent last):\n${activeMessages
              .slice(-20)
              .map((m) => `${m.role === "user" ? "User" : "You"}: ${m.content.slice(0, 1500)}`)
              .join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
    onTurn: chat.addSpoken,
  });
  const voice = realtimeOn
    ? { ...pipelineVoice, ...realtime, detail: realtime.status === "starting" ? "Connecting to OpenAI's realtime voice…" : null, since: 0, talkOver: true }
    : pipelineVoice;
  // First-run tips (docs/product/web.md#tips): seen ones and the on/off switch live in the synced settings.
  const { setSettings } = chat;
  const seeTip = useCallback(
    (id: TipId) =>
      setSettings((s) => ({
        ...s,
        tipsSeen: markSeen(normalizeSeen(s.tipsSeen), id),
      })),
    [setSettings],
  );
  const skipTips = useCallback(() => setSettings((s) => ({ ...s, tips: false })), [setSettings]);
  const replies = chat.active?.messages.filter((m) => m.role === "assistant" && m.content).length ?? 0;
  // Settings synced from an older version may not have the field yet.
  const tipsSeen = useMemo(() => normalizeSeen(chat.settings.tipsSeen), [chat.settings.tipsSeen]);
  const savedChats = chat.conversations.filter((c) => c.messages.length > 0).length;
  const online = !chat.serverError;
  const activeProject = chat.projects.find((p) => p.id === chat.active?.projectId);
  // A blank chat in a project shows the project's page; a private chat never does (nothing of it is kept).
  const projectHome = activeProject && !isPrivate ? activeProject : undefined;
  const projectHomeChats = projectHome ? projectChats(chat.conversations, projectHome.id).length : 0;
  // How the project's page adds people (docs/product/sharing.md#shared-projects): it always says, even where it can't.
  const projectPeople: PeopleAccess =
    sharedProjectsOn && me && projectHome
      ? { kind: "on", meId: me.id, onManage: () => setShareProject(projectHome.id) }
      : sharingOn && !me && account.info?.sharedProjects
        ? { kind: "signin", href: "/login?next=/app" }
        : { kind: "unavailable" };
  const messages = chat.active?.messages ?? [];
  const isEmpty = messages.length === 0;
  const currentModel = chat.models.find((m) => m.id === chat.settings.model);
  const usage = contextUsage(messages, chat.active?.summary ? estimateTokens(chat.active.summary.text) : 0);
  const lastStats = messages.findLast((m) => m.role === "assistant" && m.stats)?.stats;
  const modelName = (id: string) => modelTitle({ id }, chat.settings.modelOptions[id]?.alias);
  const picker = (placement: "up" | "down") => (
    <span data-tip="model" className="contents">
      <ModelPicker
        placement={placement}
        models={chat.models}
        value={chat.settings.model}
        forChat
        online={online}
        onChange={(model) => chat.setSettings((s) => pickModel(s, model))}
        options={chat.settings.modelOptions}
        presets={chat.settings.presets}
        preset={activePreset(chat.settings)?.id}
        onPreset={(id) =>
          chat.setSettings((s) => {
            const p = s.presets?.find((x) => x.id === id);
            return p ? pickPreset(s, p) : s;
          })
        }
        onConnect={(where) => openSettings("models", where)}
        onCustom={(model) => chat.setSettings((s) => ({ ...pickModel(s, model), customModels: [...s.customModels.filter((id) => id !== model), model].slice(-50) }))}
      />
    </span>
  );
  const chatSlash = useChatSkills(chat.settings.skills);
  const chatBases = basesFor(chat.knowledge.bases, chat.active ?? undefined, activeProject, activePreset(chat.settings));
  const pictures = messages.flatMap((m) => m.attachments?.filter((a) => a.kind === "image").map((a) => a.name) ?? []);
  const composer = (
    <Composer
      pictures={pictures}
      slashCommands={chatSlash}
      modEnter={chat.settings.sendKey === "mod-enter"}
      context={
        currentModel
          ? {
              ...usage,
              contextLength: chatWindow(currentModel),
              model: modelTitle(currentModel, chat.settings.modelOptions[currentModel.id]?.alias),
              where: isAnywhereModel(currentModel) ? currentModel.provider!.label : currentModel.provider ? `${currentModel.provider.label}, your key` : "NeuralGTR servers",
              messages: messages.length,
              summarized: !!chat.active?.summary,
              lastReply: lastStats ? { tokens: lastStats.tokens, perSecond: lastStats.ms > 0 ? (lastStats.tokens / lastStats.ms) * 1000 : 0 } : undefined,
              maxReply: chat.settings.modelOptions[currentModel.id]?.maxTokens ?? chat.settings.maxTokens,
              chat: chatUsage(messages),
              limits: currentModel.pricing && chat.activeId ? spendRows(chat.conversations, chat.activeId, chat.settings.spendLimits) : undefined,
            }
          : undefined
      }
      disabled={!!chat.serverError && chat.models.length === 0}
      isStreaming={chat.isStreaming}
      contextLength={chatWindow(chat.models.find((m) => m.id === chat.settings.model))}
      // Images work with a model that can't see when one of our vision models can describe them (lib/chat/image-describe.ts).
      vision={!!chat.models.find((m) => m.id === chat.settings.model)?.vision || !!imageDescriber(chat.models, chat.settings.model)}
      video={!!chat.models.find((m) => m.id === chat.settings.model)?.video}
      onSend={sendOrAsk}
      onStop={chat.stop}
      onVoiceMode={() => void voice.start()}
      focusKey={chat.activeId ?? undefined}
      webSearch={{
        on: chat.settings.webSearch,
        toggle: () => chat.setSettings((s) => ({ ...s, webSearch: !s.webSearch })),
      }}
      research={{
        on: chat.settings.research,
        toggle: () => chat.setSettings((s) => ({ ...s, research: !s.research })),
      }}
      think={{ on: chat.settings.think, toggle: () => chat.setSettings((s) => ({ ...s, think: !s.think })) }}
      canvas={{
        on: !!chat.canvas?.open && !preview,
        title: chat.canvas?.content.trim() ? chat.canvas.title || canvasTitle(chat.canvas.content, chat.canvas.language) : undefined,
        toggle: toggleCanvas,
      }}
      knowledge={{ names: chatBases.map((b) => b.name), open: () => setKnowledgeOpen(true) }}
      busy={chat.busy}
      queue={chat.queue}
      onSendNow={chat.sendNow}
      onUnqueue={chat.unqueue}
      modelPicker={isPhone ? undefined : picker("up")}
    />
  );

  return (
    // `relative` makes this box clip absolutely placed pieces too (screen-reader text, popovers): without it they
    // escape `overflow-hidden`, sit where a long transcript would put them and make the whole window scroll.
    <div className="relative flex h-dvh overflow-hidden bg-background pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pl-[env(safe-area-inset-left)] text-foreground">
      {/* Sidebar: a light grey column with a hairline edge; the chat fills the rest. */}
      <div
        className={`fixed inset-y-0 left-0 z-40 w-[calc(280px+env(safe-area-inset-left))] bg-sidebar pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] transition-transform max-md:max-w-[85vw] md:w-[280px] md:bg-transparent md:p-0 duration-200 md:static md:z-auto md:transition-[margin] ${
          mobileOpen ? "translate-x-0 shadow-pop" : "-translate-x-full"
        } md:translate-x-0 md:shadow-none ${desktopOpen ? "md:ml-0" : "md:-ml-[280px]"}`}
        inert={!sidebarVisible}
      >
        <Sidebar
          conversations={chat.conversations}
          projects={chat.projects}
          onNewInProject={(id) => {
            goView("chat");
            chat.newChat(id);
            setMobileOpen(false);
          }}
          onOpenProject={openProject}
          onEditProject={(p, withChat) => {
            setMobileOpen(false);
            setProjectChat(withChat ?? null);
            setProjectOpen(p);
          }}
          activeId={chat.activeId}
          onSelect={(id) => {
            chat.setActiveId(id);
            goView("chat");
            setMobileOpen(false);
          }}
          onNew={startNew}
          onSearch={() => {
            setMobileOpen(false);
            setSearchOpen(true);
          }}
          onSchedules={
            // The desktop app shows it signed out too, with a way to sign in: schedules run on the account's server.
            schedulesOffered(chat.schedules.state) || (isDesktopApp && !me)
              ? () => {
                  setMobileOpen(false);
                  setSchedulesOpen(true);
                  chat.schedules.refresh();
                }
              : undefined
          }
          onDelete={(id) => {
            // A shared chat: the owner deletes it for everyone, a member leaves it.
            const c = chat.conversations.find((x) => x.id === id);
            if (c?.shared?.role === "owner") void chat.sync.stopSharing(id).then(() => chat.deleteChat(id));
            else if (c?.shared) void chat.sync.leave(id);
            else chat.deleteChat(id);
          }}
          onRename={chat.renameChat}
          onTogglePin={chat.togglePin}
          onMove={chat.moveChat}
          onSetPinned={chat.setPinned}
          onExport={(id) => {
            const c = chat.conversations.find((x) => x.id === id);
            if (c) downloadFile(`${fileSlug(c.title)}.md`, conversationToMarkdown(c), "text/markdown");
          }}
          onShare={(id) => {
            setMobileOpen(false);
            setShareFor(id);
          }}
          onContinueInCode={
            bridge || (user && account.info?.mode !== "off")
              ? (id) => {
                  const c = chat.conversations.find((x) => x.id === id);
                  setMobileOpen(false);
                  if (c) void requestHandoff({ id: uuid(), goal: "", chat: { title: c.title, messages: c.messages }, via: "menu" });
                }
              : undefined
          }
          onDonate={() => {
            setDonateOpen(true);
            setMobileOpen(false);
          }}
          onOpenSettings={() => {
            setMobileOpen(false);
            openSettings();
          }}
          onClose={() => (isDesktop ? toggleDesktop(false) : setMobileOpen(false))}
          view={view}
          onCode={() => {
            goView("code");
            if (!isDesktop) setMobileOpen(false);
          }}
          onChats={() => {
            goView("chat");
            if (!isDesktop) setMobileOpen(false);
          }}
          codeSlot={codeHere ? setCodeSlot : undefined}
          served={served}
          account={<AccountMenu info={account.info} error={account.error} onRetry={() => void account.refresh()} onSignOut={() => void chat.accountSync.syncNow().finally(account.signOut)} />}
        />
      </div>
      {mobileOpen && (
        <button
          type="button"
          aria-label={t("closeSidebar")}
          className="fixed inset-0 z-30 bg-[var(--overlay)] md:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Main column: flat and full height. A private chat gets a dashed line. */}
      {/* While the phone drawer is open, the page behind it is out of reach (modal drawer). */}
      {/* Both views live in one box the switch animates (switchView); the hidden one keeps its state. */}
      <div className="app-main relative flex min-w-0 flex-1">
        {codeOpened && (
          <Activity mode={view === "code" ? "visible" : "hidden"}>
            {bridge ? (
              <ElsewhereFrame>{codeWorkspace}</ElsewhereFrame>
            ) : remoteOn ? (
              // In a browser: a paired computer's Code, when this browser has full access to one (docs/product/remote.md);
              // signed in, the account's synced sessions until then (docs/product/sync.md#code-sessions).
              <RemoteCode
                workspace={codeWorkspace}
                frame={codeFrame}
                page={(action) => <CodePage embedded action={action} />}
                synced={me ? (pairByLink, connecting) => <SyncedCode frame={codeFrame} relayOffered connecting={connecting} onPairByLink={pairByLink} cloud={account.info?.cloudCoding === true} /> : undefined}
              />
            ) : me ? (
              <SyncedCode frame={codeFrame} relayOffered={false} cloud={account.info?.cloudCoding === true} />
            ) : (
              codeFrame(<CodePage embedded />)
            )}
          </Activity>
        )}
        <Activity mode={view === "chat" ? "visible" : "hidden"}>
          <main
            className={`flex min-w-0 flex-1 flex-col overflow-hidden bg-background ${isPrivate ? "frame-private" : ""}`}
            inert={!isDesktop && mobileOpen}
          >
            <header
              data-titlebar="main"
              data-sidebar-closed={desktopOpen ? undefined : ""}
              className="relative flex h-16 shrink-0 items-center gap-1 px-3 max-sm:h-14 max-sm:px-2 sm:px-4"
            >
              <button type="button" onClick={() => setMobileOpen(true)} aria-label={t("openSidebar")} className={`${iconBtn} max-sm:h-10 max-sm:w-10 md:hidden`}>
                <SidebarIcon />
              </button>
              {/* Balances More + New chat on the right, so the model name sits mid-screen; on narrow phones it gives way first. */}
              {isPhone && <span aria-hidden className="w-10 min-w-0" />}
              {isPhone && <div className="flex min-w-0 flex-auto shrink-[0.01] justify-center">{picker("down")}</div>}
              {!desktopOpen && (
                <>
                  <button
                    type="button"
                    onClick={() => toggleDesktop(true)}
                    aria-label={t("openSidebar")}
                    title={t("openSidebarB", { keys: shortcuts.text("sidebar") })}
                    className={`${iconBtn} hidden md:flex`}
                  >
                    <SidebarIcon />
                  </button>
                  {/* Only when there is a chat to leave: on an empty new chat it would do nothing. */}
                  {chat.active && (
                    <button type="button" onClick={startNew} aria-label={t("newChat")} title={t("newChatO", { keys: shortcuts.text("newChat") })} className={`${iconBtn} hidden md:flex`}>
                      <PlusIcon size={18} />
                    </button>
                  )}
                </>
              )}
              {activeProject && !(isEmpty && projectHome) && (
                <button
                  type="button"
                  onClick={() => openProject(activeProject.id)}
                  title={t("openProject")}
                  className="flex min-w-0 items-center max-sm:hidden gap-1.5 rounded-full px-3 py-1.5 text-sm text-muted hover:bg-hover hover:text-foreground"
                >
                  <FolderIcon size={15} />
                  <span className="max-w-40 truncate">{activeProject.name}</span>
                </button>
              )}
              {chat.active && !isPrivate && sharingOn && (
                <button
                  type="button"
                  onClick={() => setShareFor(chat.active!.id)}
                  data-tip="share"
                  title={chat.active.shared ? t("peopleInThisChat") : t("shareThisChatOr")}
                  className={`ml-auto flex h-9 items-center gap-1.5 rounded-full px-3 text-sm transition-colors max-sm:hidden ${
                    chat.active.shared ? "bg-accent-soft text-accent-ink" : "text-muted hover:bg-hover hover:text-foreground"
                  }`}
                >
                  {chat.active.shared ? <UsersIcon size={16} /> : <ShareIcon size={16} />}
                  <span className="hidden sm:inline">{chat.active.shared ? t("shared", { members: chat.active.shared.members }) : t("share")}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setDonateOpen(true)}
                aria-label={t("donate")}
                title={t("supportNeuralgtrWithA")}
                className={`${chat.active && !isPrivate && sharingOn ? "" : "ml-auto"} flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm text-muted max-sm:hidden transition-colors hover:bg-hover hover:text-foreground`}
              >
                <HeartIcon size={16} />
                <span className="hidden sm:inline">{t("donate")}</span>
              </button>
              {bridge && <RunningModels onManage={() => openSettings("models", "local")} />}
              {isPrivate && !!chat.active?.messages.length && (
                <button
                  type="button"
                  onClick={chat.saveChat}
                  title={t("keepThisChatSave")}
                  className="flex h-9 items-center max-sm:hidden gap-1.5 rounded-full px-3 text-sm text-muted transition-colors hover:bg-hover hover:text-foreground"
                >
                  <SaveIcon size={16} />
                  <span className="hidden sm:inline">{t("saveChat")}</span>
                </button>
              )}
              <button
                type="button"
                onClick={togglePrivate}
                aria-pressed={isPrivate}
                aria-label={isPrivate ? t("turnOffPrivateChat") : t("privateChat")}
                title={isPrivate ? t("leavePrivateChatP", { keys: shortcuts.text("privateChat") }) : t("privateChatNotSaved", { keys: shortcuts.text("privateChat") })}
                className={`flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm transition-colors max-sm:h-10 max-sm:w-10 max-sm:justify-center max-sm:px-0 ${isPrivate ? "" : "max-sm:hidden"} ${
                  isPrivate
                    ? "border-transparent bg-accent-soft font-medium text-accent-ink"
                    : "border-border text-muted hover:bg-hover hover:text-foreground"
                }`}
              >
                <IncognitoIcon size={16} />
                <span className="hidden sm:inline">{t("private")}</span>
              </button>
              {isPhone && (
                <ActionMenu
                  label={t("more")}
                  direction="down"
                  align="right"
                  buttonClassName={`${iconBtn} h-10 w-10 aria-expanded:bg-hover aria-expanded:text-foreground`}
                  items={[
                    ...(chat.active && !isPrivate && sharingOn
                      ? [
                          {
                            label: chat.active.shared ? t("shared", { members: chat.active.shared.members }) : t("share"),
                            icon: chat.active.shared ? UsersIcon : ShareIcon,
                            onSelect: () => setShareFor(chat.active!.id),
                          },
                        ]
                      : []),
                    ...(activeProject
                      ? [{ label: activeProject.name, hint: t("openProject"), icon: FolderIcon, onSelect: () => openProject(activeProject.id) }]
                      : []),
                    ...(isPrivate && chat.active?.messages.length
                      ? [{ label: t("saveChat"), hint: t("keepItInYour"), icon: SaveIcon, onSelect: chat.saveChat }]
                      : []),
                    { label: t("privateChat"), hint: t("notSavedNoMemory"), icon: IncognitoIcon, onSelect: togglePrivate, on: isPrivate },
                    { label: t("donate"), hint: t("keepNeuralgtrFree"), icon: HeartIcon, onSelect: () => setDonateOpen(true) },
                  ]}
                >
                  <MoreIcon size={18} />
                </ActionMenu>
              )}
              <button type="button" onClick={startNew} aria-label={t("newChat")} className={`${iconBtn} max-sm:h-10 max-sm:w-10 md:hidden`}>
                <EditIcon size={17} />
              </button>
            </header>

            {!online && (
              <div className="mx-auto mt-2 mb-2 flex w-full max-w-3xl items-center justify-between gap-3 px-4 sm:px-6">
                <p className="min-w-0 flex-1 truncate rounded-full bg-surface px-4 py-2 text-sm text-muted" title={chat.serverError ?? ""}>
                  {t("canTReachThe", { serverError: chat.serverError ?? "" })}
                </p>
                <button type="button" onClick={chat.refreshModels} className="shrink-0 rounded-full border border-border px-4 py-2 text-sm hover:bg-hover">
                  {t("retry")}
                </button>
              </div>
            )}

            {chat.sync.notice && (
              <div className="mx-auto mt-1 mb-2 flex w-full max-w-3xl items-center gap-3 px-4 sm:px-6">
                <p role="status" className="min-w-0 flex-1 rounded-xl border border-border px-4 py-2.5 text-sm leading-5">
                  {chat.sync.notice}
                </p>
                <button type="button" onClick={chat.sync.dismissNotice} className="shrink-0 rounded-full px-3 py-2 text-sm text-muted hover:bg-hover">
                  {t("dismiss")}
                </button>
              </div>
            )}

            {account.info?.announcement && (
              <div className="mx-auto mt-1 mb-2 w-full max-w-3xl px-4 sm:px-6">
                <p role="status" className="rounded-xl border border-border px-4 py-2.5 text-sm leading-5 whitespace-pre-line">
                  {account.info.announcement}
                </p>
              </div>
            )}

            {/* One Composer at a fixed tree position, so a draft survives switching between the
                start screen and a chat. The flexible blocks around it center it when empty. */}
            {isEmpty && projectHome ? (
              // A new chat in a project is the project's page (docs/product/web.md#projects).
              <ProjectHeader
                project={projectHome}
                chats={projectHomeChats}
                people={projectPeople}
                onUpdate={(fn) => chat.updateProject(projectHome.id, fn)}
                onEdit={() => setProjectOpen(projectHome)}
              />
            ) : isEmpty ? (
              // On phones the greeting sits mid-screen and the message box at the bottom, in thumb reach.
              <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-end px-4 pb-7 max-sm:justify-center max-sm:pb-4 sm:px-6">
                <div className="animate-fade-up px-1">
                  <h1 className="text-[28px] leading-[1.25] font-semibold tracking-[-0.02em] sm:text-[36px]">
                    <span className="block">{isPrivate ? t("privateChat") : t("greeting", { part: dayPart() })}</span>
                    <span className="mt-1 block text-muted/70">{isPrivate ? t("nothingHereIsSaved") : t("whatSOnYour")}</span>
                  </h1>
                  <p className="mt-4 text-sm leading-6 text-muted">
                    {isPrivate
                      ? t("thisChatDoesNot")
                      : account.info?.user
                        ? t("freeAndPrivateYour")
                        : isDesktopApp
                          ? t("freeAndPrivateNo")
                          : t("freeAndPrivateNo2")}
                  </p>
                </div>
              </div>
            ) : (
              <MessageList
                conversationId={chat.activeId ?? ""}
                messages={messages}
                isStreaming={chat.isStreaming}
                onRegenerate={() => void chat.regenerate()}
                modelName={modelName}
                modelMenu={
                  chat.models.length > 1
                    ? (writtenBy) => (
                        <ModelPicker
                          placement="reply"
                          models={chat.models}
                          value={writtenBy ?? chat.settings.model}
                          forChat
                          online={online}
                          onChange={(model) => void chat.regenerate(model)}
                          options={chat.settings.modelOptions}
                        />
                      )
                    : undefined
                }
                onContinue={chat.continueReply}
                onEdit={chat.editMessage}
                onBranch={chat.switchBranch}
                // The model writing the reply, which may be one asked for this reply alone.
                provider={waitLabel(chat.models.find((m) => m.id === (messages.at(-1)?.replyModel ?? chat.settings.model)))}
                citations={!!chat.settings.citations}
                shared={
                  chat.active?.shared && me
                    ? {
                        meId: me.id,
                        owner: chat.active.shared.role === "owner",
                        onReport: (messageId) => setReportFor({ chatId: chat.active!.shared!.id, messageId }),
                        onRemove: (messageId) => void chat.sync.removeMessage(chat.active!.id, messageId),
                      }
                    : undefined
                }
              />
            )}
            <div className={`mx-auto w-full ${isEmpty && projectHome ? "max-w-5xl" : "max-w-3xl"} shrink-0 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] max-sm:order-2 max-sm:px-3 max-sm:pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6`}>
              {awaitingPlace && (
                <LocationPrompt
                  message={awaitingPlace[0]}
                  onLocation={sendWithPlace}
                  onSkip={() => sendWithoutPlace(false)}
                  onNever={() => sendWithoutPlace(true)}
                />
              )}
              <UpdateBanner busy={chat.isStreaming} />
              {nudge && promptEvery > 0 && <SignupNudge signupOpen={account.info?.signup !== "closed"} onDismiss={dismissNudge} />}
              {chat.sync.typing && (
                <p role="status" className="mb-2 px-2 text-xs text-muted">
                  {t("replyingTo", { typing: chat.sync.typing })}
                </p>
              )}
              <ModelSwitchNote change={chat.isStreaming ? null : modelSwitch(lastStats?.model, currentModel, usage.used)} name={currentModel ? modelName(currentModel.id) : ""} />
              {composer}
              {!isEmpty && (
                <p className="mt-2 text-center text-xs text-muted">
                  {isPrivate ? t("privateChatNotSaved2") : ""}
                  {t("aiCanMakeMistakes")}
                </p>
              )}
            </div>
            {isEmpty && projectHome && (
              <ProjectPanels
                project={projectHome}
                conversations={chat.conversations}
                memories={chat.memories}
                memoryOn={chat.settings.memory}
                bases={chat.knowledge.bases}
                codeSessions={chat.codeSessions}
                people={projectPeople}
                onUpdate={(fn) => chat.updateProject(projectHome.id, fn)}
                onOpenChat={(id) => chat.setActiveId(id)}
                onAddMemory={(text) => chat.addMemory(text, "project", projectHome.id)}
                onForgetMemory={chat.deleteMemory}
                onOpenCode={bridge ? (projectId, sessionId) => {
                  setCodeOpen({ key: uuid(), projectId, sessionId });
                  goView("code");
                } : undefined}
              />
            )}
            {isEmpty && !projectHome && (
              // Phones: one row of suggestions above the message box, swiped sideways.
              <div className="mx-auto w-full max-w-3xl flex-1 px-4 pb-6 max-sm:order-1 max-sm:flex-none max-sm:px-0 max-sm:pb-2 sm:px-6">
                <div className="grid grid-cols-1 gap-3 max-sm:flex max-sm:snap-x max-sm:snap-mandatory max-sm:scroll-px-3 max-sm:overflow-x-auto max-sm:px-3 max-sm:[scrollbar-width:none] sm:grid-cols-2">
                  {SUGGESTIONS.map((s) => {
                    const prompt = t("suggestions.prompt", { id: s.id });
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => sendOrAsk(prompt)}
                        disabled={!online || chat.isStreaming}
                        className="flex flex-col gap-2 rounded-2xl border border-border bg-background px-4 py-3.5 text-left transition-colors hover:bg-surface disabled:pointer-events-none disabled:opacity-50 max-sm:w-[72%] max-sm:shrink-0 max-sm:snap-start max-sm:gap-1 max-sm:py-3"
                      >
                        <span className="flex items-center gap-2 text-[13px] text-muted">
                          <s.icon size={15} />
                          {t("suggestions.label", { id: s.id })}
                        </span>
                        <span className="text-[15px] leading-snug font-medium">{prompt}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </main>
        </Activity>
      </div>
      {chat.canvas?.open && !preview && (
        <CanvasPanel canvas={chat.canvas} busy={chat.isStreaming} onChange={setCanvas} onEdit={chat.editCanvas} onStop={chat.stop} />
      )}
      <PreviewPanel dark={theme === "dark" || (theme === "system" && prefersDark)} />
      {(voice.status !== "off" || voice.error) && (
        <VoiceMode
          status={voice.status}
          detail={voice.detail}
          error={voice.error}
          heard={voice.heard}
          since={voice.since}
          provider={waitLabel(currentModel)}
          searching={streamingReply?.search?.status === "searching" || streamingReply?.search?.status === "reading"}
          answering={!!streamingReply?.content}
          naturalVoice={!realtimeOn && chat.settings.naturalVoice}
          talkOver={voice.talkOver}
          onLevel={voice.onLevel}
          onInterrupt={voice.interrupt}
          onEnd={() => {
            voice.stop();
            chat.stop();
          }}
        />
      )}

      <FeatureTips
        enabled={chat.settings.tips !== false}
        seen={tipsSeen}
        onSeen={seeTip}
        onSkip={skipTips}
        replies={replies}
        chats={savedChats}
        vision={!!chat.models.find((m) => m.id === chat.settings.model)?.vision}
        streaming={chat.isStreaming}
        paused={voice.status !== "off" || welcomeOpen || whatsNew.notes !== null}
      />
      <WelcomeDialog
        open={welcomeOpen}
        onClose={closeWelcome}
        onChoose={
          bridge
            ? (route: Route, ready?: boolean) => {
                closeWelcome();
                // A model on this computer that the dialog couldn't set up, and your own key, are set up in Settings → Models.
                if (route === "key" || (route === "local" && !ready)) openSettings("models");
              }
            : undefined
        }
      />
      <DonateDialog open={donateOpen} onClose={() => setDonateOpen(false)} />
      {isDesktopApp && <McpFormDialog />}
      {handoff.state.status !== "idle" && <HandoffDialog state={handoff.state} dispatch={handoff.dispatch} onStart={handoff.start} onCancel={handoff.cancel} />}
      {terminalHandoff.state.status !== "idle" && <TerminalHandoffDialog state={terminalHandoff.state} dispatch={terminalHandoff.dispatch} onMake={terminalHandoff.make} onClose={terminalHandoff.close} />}
      {isDesktopApp && <ScreenSetupDialog />}
      {whatsNew.notes && !welcomeOpen && <WhatsNewDialog notes={whatsNew.notes} onClose={whatsNew.close} />}
      <ProjectDialog
        project={projectOpen}
        onPeople={sharedProjectsOn && me ? setShareProject : undefined}
        onSave={(p) => {
          chat.saveProject(p);
          if (projectOpen !== "new") return;
          // A new project holds the chat it was made for, or opens a new chat in it, ready to type.
          if (projectChat) chat.moveChat(projectChat, p.id);
          else {
            goView("chat");
            chat.newChat(p.id);
          }
        }}
        onDelete={(id) => {
          // A shared project stops being shared for everyone first; if that fails it stays, and shared.
          const p = chat.projects.find((x) => x.id === id);
          if (p?.shared?.role === "owner" && me) void chat.projectShares.unshare(id, me.id).then(() => chat.deleteProject(id), (e: Error) => window.alert(e.message));
          else chat.deleteProject(id);
        }}
        onClose={() => {
          setProjectOpen(null);
          setProjectChat(null);
        }}
      />
      <SettingsPage
        open={settingsOpen}
        section={settingsSection}
        modelsTab={modelsTab}
        onClose={() => {
          setSettingsOpen(false);
          setGoogleResult(null);
        }}
        signedIn={!!user}
        features={features}
        sharedModels={!!account.info && account.info.mode !== "off" && !features.off("providers") && account.info.sharedModels === true}
        onAccountChanged={refreshAccount}
        googleResult={googleResult}
        settings={chat.settings}
        onChange={chat.setSettings}
        theme={theme}
        onThemeChange={setTheme}
        customTheme={customTheme}
        onCustomTheme={setCustomTheme}
        serverError={chat.serverError}
        onRetryServer={chat.refreshModels}
        onClearAll={chat.clearAll}
        conversations={chat.conversations}
        onImport={chat.importChats}
        memories={chat.memories}
        projects={chat.projects}
        onAddMemory={chat.addMemory}
        onUpdateMemory={chat.updateMemory}
        onDeleteMemory={chat.deleteMemory}
        onClearMemories={chat.clearMemories}
        knowledge={chat.knowledge}
        accountSync={chat.accountSync}
        models={chat.models}
      />
      <KnowledgePicker
        open={knowledgeOpen}
        bases={chat.knowledge.bases}
        chosen={chat.active?.knowledge ?? []}
        fromProject={activeProject?.knowledge ?? []}
        onChange={(ids) => chat.activeId && chat.setChatKnowledge(chat.activeId, ids)}
        onManage={() => {
          setKnowledgeOpen(false);
          openSettings("knowledge");
        }}
        onClose={() => setKnowledgeOpen(false)}
      />
      <SchedulesDialog
        open={schedulesOpen}
        onClose={() => setSchedulesOpen(false)}
        schedules={chat.schedules}
        signedOut={isDesktopApp && !me}
        models={chat.models}
        modelOptions={chat.settings.modelOptions}
        defaultModel={chat.settings.model}
        chatIds={new Set(chat.conversations.map((c) => c.id))}
        onOpenChat={(id) => {
          chat.setActiveId(id);
          goView("chat");
        }}
      />
      <SearchDialog
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        conversations={chat.conversations}
        onSelect={(id) => {
          chat.setActiveId(id);
          goView("chat");
        }}
      />
      <ShareDialog
        open={shareFor !== null}
        onClose={() => setShareFor(null)}
        conversation={chat.conversations.find((c) => c.id === shareFor) ?? null}
        meId={me?.id ?? null}
        meName={me?.name ?? ""}
        accountsOn={sharingOn}
        onShare={chat.sync.share}
        onStop={chat.sync.stopSharing}
        onLeave={chat.sync.leave}
        onSetLink={chat.sync.setLink}
        project={(() => {
          const c = chat.conversations.find((x) => x.id === shareFor);
          const p = c && chat.projects.find((x) => x.id === c.projectId);
          return p?.shared && c
            ? { name: p.name, members: p.shared.members, onShare: async () => void (await chat.sync.share(c.id, p.shared!.id)) }
            : undefined;
        })()}
        onReport={() => {
          const c = chat.conversations.find((x) => x.id === shareFor);
          setShareFor(null);
          if (c?.shared) setReportFor({ chatId: c.shared.id });
        }}
      />
      {sharedProjectsOn && (
        <ProjectShareDialog
          project={chat.projects.find((p) => p.id === shareProject) ?? null}
          meId={me?.id ?? null}
        meName={me?.name ?? ""}
          onClose={() => setShareProject(null)}
          onShare={chat.projectShares.share}
          onUnshare={(id) => chat.projectShares.unshare(id, me?.id ?? "")}
          onChanged={() => void chat.projectShares.refresh()}
        />
      )}
      <ReportDialog open={reportFor !== null} onClose={() => setReportFor(null)} target={reportFor ?? {}} />
    </div>
  );
}

/** The context card's spending-limit rows: each limit set, with what is spent against it. */
function spendRows(conversations: Conversation[], convId: string, limits: SpendLimits | undefined) {
  if (!limits?.chat && !limits?.day) return undefined;
  const s = spendState(conversations, convId, limits, Date.now());
  return [
    ...(limits.chat ? [{ kind: "chat" as const, spent: s.chat, limit: limits.chat }] : []),
    ...(limits.day ? [{ kind: "day" as const, spent: s.day, limit: limits.day }] : []),
  ];
}
