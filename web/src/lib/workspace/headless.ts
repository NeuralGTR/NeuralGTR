/**
 * The app's chats, settings and account running without a page (docs/product/desktop-core.md#chats-settings-and-accounts):
 * the same hooks as the page's (hooks/use-workspace.ts), rendered by React into nothing, told to the native app as
 * `chat-protocol/v1` (protocol.ts). The caller gives this process what a page has first: storage, `fetch` for the app's
 * own server and the desktop bridge (desktop/src/app-host/page/).
 */

import { NextIntlClientProvider } from "next-intl";
import { createContext, createElement, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type ComponentType } from "react";
import createReconciler, { type OpaqueRoot } from "react-reconciler";
import { ConcurrentRoot, DefaultEventPriority, NoEventPriority } from "react-reconciler/constants.js";

import { useLocalSetup } from "@/hooks/use-local-setup";
import { useFirstRun, useWelcome } from "@/hooks/use-first-run";
import { useIsClient } from "@/hooks/use-is-client";
import { useLinkedWorkspaces } from "@/hooks/use-linked-workspaces";
import { useCodeHandoff, type HandoffStart } from "@/hooks/use-code-handoff";
import { useConnectors, useMcpApps } from "@/hooks/use-connectors";
import { codeSettings, onCodeSettings } from "@/lib/agent/code-settings";
import { useManagedPolicy } from "@/lib/desktop/managed-policy-client";
import { useLocalApi } from "@/hooks/use-local-api";
import { useLocalImport, useLocalModels } from "@/hooks/use-local-models";
import { usePreferences } from "@/hooks/use-preferences";
import { useReadAhead, useReadAheadState } from "@/hooks/use-read-ahead";
import { useSideQuestion } from "@/hooks/use-side-question";
import { useChatVoice, type ChatVoice } from "@/hooks/use-chat-voice";
import { useWorkspace, type Workspace } from "@/hooks/use-workspace";
import { startLocale } from "@/lib/i18n/core";
import { formats, ignoreTimeZoneFallback } from "@/lib/i18n/formats";
import { onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { takeStartedModel, type DownloadState, type LocalStatus } from "@/lib/models/local-models";
import { afterDeleted } from "@/lib/models/model-choice";
import { pickModel } from "@/lib/models/presets";
import { onShortcuts, savedShortcuts } from "@/lib/shortcuts";
import type { Preferences } from "@/lib/sync/preferences";
import { messagesFor, type Locale } from "@/messages";

import { runCommand, type Reach } from "./commands";
import { computersView, onComputersView } from "./computers";
import { onThemes, pluginLook, readThemes, themeViews } from "./plugin-looks";
import { welcomeView, type First } from "./first-commands";
import { handoffView, type Handoff } from "./handoff-commands";
import type { ChatEvent, ChatState } from "./protocol";
import { chatEvents } from "./publish";
import { sideRequest, sideView, type Side, type SideOf } from "./side-commands";
import { emptyState, stateOf, type LocalPart } from "./state";
import { SOUND_COMMANDS, voiceView } from "./voice-commands";
import { NATIVE_SOUND } from "./voice-sound";

/** Nothing is drawn, so nothing is ever made: React only runs the hooks. */
let priority: number = NoEventPriority;
const nothing = () => undefined;
const never = () => {
  throw new Error("There is no page to draw on.");
};
const React = createReconciler({
  rendererPackageName: "neuralgtr-headless",
  rendererVersion: "1",
  extraDevToolsConfig: null,
  supportsMutation: true,
  supportsPersistence: false,
  supportsHydration: false,
  isPrimaryRenderer: true,
  supportsMicrotasks: true,
  scheduleMicrotask: queueMicrotask,
  scheduleTimeout: setTimeout,
  cancelTimeout: clearTimeout,
  noTimeout: -1,
  getRootHostContext: () => null,
  getChildHostContext: (parent: null) => parent,
  getPublicInstance: (i: never) => i,
  prepareForCommit: () => null,
  resetAfterCommit: nothing,
  preparePortalMount: nothing,
  clearContainer: nothing,
  shouldSetTextContent: () => false,
  createInstance: never,
  createTextInstance: never,
  appendInitialChild: nothing,
  finalizeInitialChildren: () => false,
  getInstanceFromNode: () => null,
  beforeActiveInstanceBlur: nothing,
  afterActiveInstanceBlur: nothing,
  prepareScopeUpdate: nothing,
  getInstanceFromScope: () => null,
  detachDeletedInstance: nothing,
  setCurrentUpdatePriority: (p: number) => void (priority = p),
  getCurrentUpdatePriority: () => priority,
  resolveUpdatePriority: () => priority || DefaultEventPriority,
  NotPendingTransition: null,
  HostTransitionContext: createContext(null) as never,
  resetFormInstance: nothing,
  requestPostPaintCallback: nothing,
  shouldAttemptEagerTransition: () => false,
  trackSchedulerEvent: nothing,
  resolveEventType: () => null,
  resolveEventTimeStamp: () => -1.1,
  maySuspendCommit: () => false,
  maySuspendCommitOnUpdate: () => false,
  maySuspendCommitInSyncRender: () => false,
  preloadInstance: () => true,
  startSuspendingCommit: () => null,
  suspendInstance: nothing,
  suspendOnActiveViewTransition: nothing,
  waitForCommitToBeReady: () => null,
  getSuspendedCommitReason: () => null,
} as unknown as Parameters<typeof createReconciler>[0]);

/** Its children are given as an argument, which its type doesn't know. */
const IntlProvider = NextIntlClientProvider as ComponentType<Omit<ComponentProps<typeof NextIntlClientProvider>, "children">>;

type LocalSetup = ReturnType<typeof useLocalSetup>;
type LocalApi = ReturnType<typeof useLocalApi>;
type ConnectorsNow = { list: ReturnType<typeof useConnectors>; apps: ReturnType<typeof useMcpApps> };

interface Props {
  onRender: (w: Workspace, p: Preferences, local: LocalPart, setup: LocalSetup, api: LocalApi, connectors: ConnectorsNow, handoff: Handoff, side: Side, first: First, voice: ChatVoice) => void;
}

function Headless({ onRender }: Props) {
  const isClient = useIsClient();
  const workspace = useWorkspace();
  const preferences = usePreferences();
  const { chat } = workspace;
  // What the page does beside the hooks above in the desktop app (components/chat/chat-app.tsx).
  useLinkedWorkspaces(chat.projects, chat.memories, isClient);
  const [status, setStatus] = useState<LocalStatus | null>(null);
  useLocalModels("chat", chat.settings.model, () => chat.setSettings((s) => ({ ...s, model: afterDeleted(chat.models, s.model) })), setStatus);
  useEffect(() => onDesktopEvent("local-models:progress", (d) => setStatus((s) => s && { ...s, download: d as DownloadState })), []);
  // A model the user just started becomes the chat's once it runs, as in the picker (components/chat/model-picker.tsx).
  const { models, setSettings } = chat;
  useEffect(() => {
    const started = takeStartedModel(models);
    if (started) setSettings((s) => (s.model === started ? s : pickModel(s, started)));
  }, [models, setSettings]);
  const setup = useLocalSetup(status);
  const first = { ...useWelcome(), ...useFirstRun(status) };
  const { view: importing } = useLocalImport();
  const api = useLocalApi();
  // Connecting is asking to use it: chats offer connectors from the next message.
  const list = useConnectors(() => setSettings((s) => (s.mcpInChats ? s : { ...s, mcpInChats: true })));
  const apps = useMcpApps();
  // Drawn again as a model reads on.
  useReadAheadState();
  useSyncExternalStore(onCodeSettings, codeSettings);
  useSyncExternalStore(onComputersView, computersView);
  useSyncExternalStore(onThemes, themeViews);
  useSyncExternalStore(onThemes, pluginLook);
  useEffect(() => void readThemes(), []);
  // The window makes the session it answers with (handoff-commands.ts).
  const made = useRef<HandoffStart | null>(null);
  const handoff = useCodeHandoff(true, useCallback((s: HandoffStart) => void (made.current = s), []));
  const [of, about] = useState<SideOf>({ session: "", model: "" });
  const side = { ...useSideQuestion(useMemo(() => sideRequest(of, models), [of, models]), null), of, about };
  const { policy } = useManagedPolicy();
  const voice = useChatVoice(chat, chat.send, NATIVE_SOUND);
  // And when a shortcut gets other keys.
  useSyncExternalStore(onShortcuts, savedShortcuts);
  useReadAhead(!chat.isStreaming, chat.settings.model, chat.models.find((m) => m.id === chat.settings.model)?.provider?.label, chat.readChatAhead);
  useEffect(() => onRender(workspace, preferences, { status, setup: { plan: setup.plan, state: setup.state }, welcome: welcomeView(first), importing, api: api.api, connectors: { ...list, apps }, policy, handoff: handoffView(handoff), side: sideView(side), voice: voiceView(voice) }, setup, api, { list, apps }, { ...handoff, made }, side, first, voice));
  return null;
}

export interface HeadlessWorkspace {
  /** What there is now. */
  state(): ChatState;
  /** Does what a client asks; rejects with the words to show. */
  command(cmd: unknown): Promise<unknown>;
  stop(): void;
}

/** Text arrives many times a second: a client hears of it this often at most. */
const EVERY_MS = 33;

export async function startWorkspace(locale: Locale, emit: (ev: ChatEvent) => void, crashed: (e: unknown) => void): Promise<HeadlessWorkspace> {
  await startLocale(locale);
  const messages = messagesFor(locale);
  let told: ChatState = emptyState();
  let now: Workspace | null = null;
  let preferences: Preferences | null = null;
  let local: LocalPart | null = null;
  let setup: LocalSetup | null = null;
  let api: LocalApi | null = null;
  let connectors: ConnectorsNow | null = null;
  let handoff: Handoff | null = null;
  let side: Side | null = null;
  let first: First | null = null;
  let voice: ChatVoice | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const publish = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!now || !preferences || !local) return;
    const next = stateOf(now, preferences, local, told);
    let { seq } = told;
    const events = chatEvents(told, next).map((ev) => ({ ...ev, seq: ++seq }));
    told = { ...next, seq };
    events.forEach(emit);
  };
  const onRender = (w: Workspace, p: Preferences, l: LocalPart, s: LocalSetup, a: LocalApi, c: ConnectorsNow, h: Handoff, q: Side, f: First, v: ChatVoice) => {
    [now, preferences, local, setup, api, connectors, handoff, side, first, voice] = [w, p, l, s, a, c, h, q, f, v];
    timer ??= setTimeout(publish, EVERY_MS);
  };

  const root: OpaqueRoot = React.createContainer({} as never, ConcurrentRoot, null, false, null, "", crashed, crashed, console.error, nothing, null);
  /** Renders what changed at once, effects too, so what comes next sees it. */
  const settle = () => {
    const app = createElement(IntlProvider, { locale, messages, formats, onError: ignoreTimeZoneFallback }, createElement(Headless, { onRender }));
    React.updateContainerSync(app, root, null, nothing);
    React.flushSyncWork();
    React.flushPassiveEffects();
  };
  const latest = (): Workspace => {
    if (!now) throw new Error("The chats aren't running.");
    return now;
  };
  const reach: Reach = { now: latest, settle, setup: () => setup!, api: () => api!, connectors: () => connectors!, handoff: () => handoff!, side: () => side!, first: () => first!, voice: () => voice! };
  settle();
  publish();

  return {
    state: () => {
      publish();
      return told;
    },
    async command(cmd) {
      if (SOUND_COMMANDS.has((cmd as { type?: unknown } | null)?.type)) return (await runCommand(cmd, reach)) ?? null;
      // The one before may still be finishing: what it changed counts for this one.
      if (now) settle();
      try {
        return await runCommand(cmd, reach);
      } finally {
        if (now) settle();
        // Everything the command changed is told before its answer.
        publish();
      }
    },
    stop() {
      if (timer) clearTimeout(timer);
      now = null;
      React.updateContainerSync(null, root, null, nothing);
      React.flushSyncWork();
      React.flushPassiveEffects();
    },
  };
}
