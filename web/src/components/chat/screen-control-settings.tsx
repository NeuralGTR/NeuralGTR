"use client";

import { useEffect, useState } from "react";

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { openScreenSetup, readScreenSettings, saveScreenSettings, screenControlOn, type ScreenSettings } from "@/lib/desktop/screen";
import { readPermissions, type ScreenPermissions } from "@/lib/desktop/screen-setup-machine";

import { Row, Switch, secondaryBtn } from "./settings-controls";

/**
 * Settings → screen control (docs/product/desktop.md#screen-control), in the desktop app while it is on: whether macOS
 * has given the permissions (with the setup a click away), and whether to be asked before each app. The main process
 * keeps the setting and applies it.
 */
export function ScreenControlSettings() {
  const [on, setOn] = useState(false);
  const [perms, setPerms] = useState<ScreenPermissions | null>(null);
  const [settings, setSettings] = useState<ScreenSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void screenControlOn().then(async (enabled) => {
      if (!live || !enabled) return;
      setOn(true);
      const [p, s] = await Promise.all([desktopCall("screen:permissions").then(readPermissions), readScreenSettings()]).catch(() => [null, null] as const);
      if (!live) return;
      setPerms(p);
      setSettings(s);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!on) return null;
  const ready = !perms?.needed || (perms.accessibility === "granted" && perms.screenRecording === "granted");
  const change = (ask: boolean) => {
    setError(null);
    setSettings({ ask });
    void saveScreenSettings({ ask }).catch(() => {
      setSettings({ ask: !ask });
      setError("NeuralGTR couldn't save this setting.");
    });
  };

  return (
    <>
      <Row
        title="Screen control"
        hint={`When you ask, the model can see your screen and click, type and scroll in your apps. The screen's edges glow while it works; Esc or Stop ends it. Password managers, terminals and system settings stay off limits.${
          perms?.needed ? (ready ? " macOS permissions: allowed." : " macOS needs your permission first.") : ""
        }`}
      >
        {perms?.needed && !ready && (
          <button type="button" className={secondaryBtn} onClick={openScreenSetup}>
            Set up
          </button>
        )}
      </Row>
      <Row
        title="Ask before using each app"
        hint={
          error ??
          "Off: asking the model to use your screen is enough. On: NeuralGTR asks before it starts, then before its first click or key in each app, until screen control ends."
        }
      >
        <Switch checked={settings?.ask ?? false} onChange={change} label="Ask before using each app" />
      </Row>
    </>
  );
}
