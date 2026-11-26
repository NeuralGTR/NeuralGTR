"use client";

import { useCallback, useEffect, useState } from "react";

import type { PluginInfo } from "@/lib/agent/plugins";

import { desktopBridge, desktopCall } from "./desktop-bridge";

/**
 * Plugins as the desktop app lists them (docs/product/desktop.md#plugins): yours, plus a project's when one is given.
 * Only approved ones carry their themes and slots. `approve` asks, in the app's native dialog, about each one not
 * approved yet; `forget` turns one off until it is approved again. Outside the desktop app there are none.
 */
export function usePlugins(project?: string) {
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
  useEffect(() => void load(), [load]);
  return {
    plugins,
    approve: () => load(true),
    forget: (id: string) => desktopCall("code:plugin-forget", { project, id }).then(() => load()),
  };
}
