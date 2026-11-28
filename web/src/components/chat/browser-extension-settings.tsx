"use client";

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
  const browsers = status.connected.map((c) => `${c.browser} ${c.version}`.trim()).join(", ");
  const summary = status.error
    ? status.error
    : status.connected.length
      ? `Connected: ${browsers}. Chats and Code can use it; it asks you about each new site.`
      : status.paired
        ? `Paired with ${status.paired === 1 ? "a browser" : `${status.paired} browsers`}, not open now. It connects again by itself when Chrome is running.`
        : status.account
          ? "Not connected yet. Sign NeuralGTR for Chrome in to the same account as this app and it connects by itself within 30 seconds, or pair it with a code."
          : "Not paired. Install NeuralGTR for Chrome and sign it in to the same account as this app (Sign in in the account menu), or pair it with a code.";

  return (
    <Row
      title="Browser extension"
      hint="Lets chats and Code use your own Chrome, signed in where you are: open pages, read them, click and fill forms, in a tab group named NeuralGTR. The tab it works in glows and shows its cursor; Pause in the extension's side panel stops it at once, and its settings can ask before it acts on a new site."
      stack
    >
      <div className="flex flex-col gap-2 text-sm">
        <p className="text-muted">{summary}</p>
        {pairing ? (
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Click the extension&apos;s button, choose <b>More → Settings</b> and type this under <b>Connected</b>:{" "}
              <code className="rounded-md border border-black/10 px-2 py-1 font-mono text-base tracking-widest text-foreground dark:border-white/15">{pairing.code}</code>
            </span>
            <button type="button" onClick={() => void command("browser.pair-cancel")} className={secondaryBtn}>
              Cancel
            </button>
          </div>
        ) : (
          !status.error && (
            <div>
              <button type="button" onClick={() => void command("browser.pair")} className={`${secondaryBtn} max-md:min-h-11`}>
                {status.paired ? "Pair another browser" : "Pair a browser"}
              </button>
            </div>
          )
        )}
        {error && <p className="text-red-600 dark:text-red-400">{error}</p>}
      </div>
    </Row>
  );
}
