"use client";

import { useCallback, useEffect, useState } from "react";

import type { PluginInfo } from "@/lib/agent/plugins";

import { desktopBridge, desktopCall } from "./desktop-bridge";
import { forgetPanels } from "./plugin-panels";

/** Told to every list on the page when a plugin is turned on or off, installed, updated or removed. */
const changed = new EventTarget();
const tell = () => changed.dispatchEvent(new Event("change"));

/**
 * Plugins as the desktop app lists them (docs/product/code.md#plugins): yours, plus a project's when one is given.
 * Only approved ones carry their themes and slots. `approve` asks, in the app's native dialog, about each one not
 * approved yet; `forget` turns one off until it is approved again. Outside the desktop app there are none.
 * They are read again when `running` changes: a turn asks about the project's.
 */
export function usePlugins(project?: string, running = false) {
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(() => (desktopBridge()?.call ? null : []));
  const load = useCallback(
    (ask = false) =>
      desktopBridge()?.call
        ? desktopCall<{ plugins: PluginInfo[] }>("code:plugins", { project, ask }).then(
            (r) => setPlugins(r.plugins),
            () => setPlugins([]), // an older desktop app without plugins
          )
        : Promise.resolve(),
    [project],
  );
  useEffect(() => {
    const again = () => void load();
    again();
    changed.addEventListener("change", again);
    return () => changed.removeEventListener("change", again);
  }, [load, running]);
  return {
    plugins,
    approve: () => load(true).then(tell),
    forget: (id: string) => desktopCall("code:plugin-forget", { project, id }).then(tell),
  };
}

/** Installs from npm or a git repository, once the user allowed it in the native dialog; false when they didn't. */
export const installPlugin = (source: string) => desktopCall<{ id: string | null }>("code:plugin-install", { source }).then((r) => (tell(), !!r.id));
/** The version or commit an update would bring, or null when it is the newest. Asks npm or the repository. */
export const newestPlugin = (id: string) => desktopCall<{ newest: string | null }>("code:plugin-check", { id }).then((r) => r.newest);
export const updatePlugin = (id: string) => desktopCall<{ id: string | null }>("code:plugin-update", { id }).then((r) => (tell(), !!r.id));
export const removePlugin = (id: string) =>
  desktopCall<{ removed: boolean }>("code:plugin-remove", { id }).then((r) => {
    if (r.removed) forgetPanels(id);
    tell();
    return r.removed;
  });
