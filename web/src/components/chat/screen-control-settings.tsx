"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { desktopCall } from "@/lib/desktop/desktop-bridge";
import { openScreenSetup, readScreenSettings, readScreenStatus, saveScreenSettings, type ScreenSettings } from "@/lib/desktop/screen";
import { readPermissions, type ScreenPermissions } from "@/lib/desktop/screen-setup-machine";

import { Row, Switch, secondaryBtn } from "./settings-controls";

/**
 * Settings → screen control (docs/product/desktop.md#screen-control), in the desktop app where it is installed: whether
 * it is on (off only once the user said no, to the first-use question or here), whether macOS has given the permissions
 * (with the setup a click away), and whether to be asked before each app. The main process keeps the settings and
 * applies them.
 */
export function ScreenControlSettings() {
  const t = useTranslations("settings.screenControl");
  const [installed, setInstalled] = useState(false);
  const [perms, setPerms] = useState<ScreenPermissions | null>(null);
  const [settings, setSettings] = useState<ScreenSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void readScreenStatus().then(async (s) => {
      if (!live || !s.installed) return;
      setInstalled(true);
      const [p, saved] = await Promise.all([desktopCall("screen:permissions").then(readPermissions), readScreenSettings()]).catch(() => [null, null] as const);
      if (!live) return;
      setPerms(p);
      setSettings(saved);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!installed || !settings) return null;
  const on = settings.access !== "denied";
  const ready = !perms?.needed || (perms.accessibility === "granted" && perms.screenRecording === "granted");
  const change = (next: ScreenSettings) => {
    const before = settings;
    setError(null);
    setSettings(next);
    void saveScreenSettings(next).catch(() => {
      setSettings(before);
      setError(t("couldntSave"));
    });
  };

  return (
    <>
      <Row title={t("screenControl")} hint={on ? t("whenYouAskThe", { value: perms?.needed ? (ready ? t("macAllowed") : t("macNeedsPermission")) : "" }) : (error ?? t("offYouSaidNo"))}>
        <span className="flex items-center gap-3">
          {on && perms?.needed && !ready && (
            <button type="button" className={secondaryBtn} onClick={openScreenSetup}>
              {t("setUp")}
            </button>
          )}
          {/* Turning it on here is the user's yes, the same as Allow in the first-use question. */}
          <Switch checked={on} onChange={(v) => change({ ...settings, access: v ? "allowed" : "denied" })} label={t("screenControl")} />
        </span>
      </Row>
      {on && (
        <Row title={t("askBeforeUsingEach")} hint={error ?? t("offAskingTheModel")}>
          <Switch checked={settings.ask} onChange={(ask) => change({ ...settings, ask })} label={t("askBeforeUsingEach")} />
        </Row>
      )}
    </>
  );
}
