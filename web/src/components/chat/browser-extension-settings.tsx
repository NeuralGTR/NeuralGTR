"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { desktopBrowserCommand, desktopBrowserStatus } from "@/lib/browser/client";
import type { BrowserLinkStatus } from "@/lib/browser/link";

import { Row, secondaryBtn } from "./settings-controls";

/**
 * Settings → Code → Browser extension (docs/product/browser-extension.md#connecting-the-desktop-app-and-ngtr): pairs
 * the user's Chrome with this app. The agent host holds the link and the pairing, so this only shows its status
 * (refreshed while the page is open) and starts or ends a pairing.
 */
export function BrowserExtensionSettings() {
  const tr = useTranslations("settings.browserExtension");
  const format = useFormatter();
  const [status, setStatus] = useState<BrowserLinkStatus | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    const load = () => void desktopBrowserStatus().then((s) => live && setStatus(s));
    load();
    const t = setInterval(load, 1500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, []);

  const command = (type: "browser.pair" | "browser.pair-cancel") =>
    desktopBrowserCommand(type).then(
      () => desktopBrowserStatus().then(setStatus),
      (e: unknown) => setError(e instanceof Error ? e.message : String(e)),
    );

  if (!status) return null;
  const pairing = status.pairing;
  const browsers = format.list(status.connected.map((c) => `${c.browser} ${c.version}`.trim()), "and");
  const summary = status.error
    ? status.error
    : status.connected.length
      ? tr("summary.connected", { browsers })
      : status.paired
        ? tr("summary.paired", { count: status.paired })
        : status.account
          ? tr("summary.notConnected")
          : tr("summary.notPaired");

  return (
    <Row
      title={tr("browserExtension")}
      hint={tr("letsChatsAndCode")}
      stack
    >
      <div className="flex flex-col gap-2 text-sm">
        <p className="text-muted">{summary}</p>
        {pairing ? (
          <div className="flex flex-wrap items-center gap-3">
            <span>
              {tr.rich("clickTheExtensionS", { b: (chunks) => <b>{chunks}</b> })}
              <code className="rounded-md border border-black/10 px-2 py-1 font-mono text-base tracking-widest text-foreground dark:border-white/15">{pairing.code}</code>
            </span>
            <button type="button" onClick={() => void command("browser.pair-cancel")} className={secondaryBtn}>
              {tr("cancel")}
            </button>
          </div>
        ) : (
          !status.error && (
            <div>
              <button type="button" onClick={() => void command("browser.pair")} className={`${secondaryBtn} max-md:min-h-11`}>
                {status.paired ? tr("pairAnotherBrowser") : tr("pairABrowser")}
              </button>
            </div>
          )
        )}
        {error && <p className="text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </Row>
  );
}
