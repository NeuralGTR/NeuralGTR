"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import type { DownloadPackage } from "@/lib/changelog/downloads";

type Hints = { platform?: string; getHighEntropyValues?: (h: string[]) => Promise<{ architecture?: string }> };
const hintsOf = () => (navigator as Navigator & { userAgentData?: Hints }).userAgentData;

/** The visitor's system as far as the browser says without asking: null on a phone or when it can't tell. */
function systemNow(): "mac" | "windows" | "linux" | null {
  const ua = navigator.userAgent;
  const platform = hintsOf()?.platform ?? "";
  // iPhone and iPad (iPadOS also says "Macintosh", but has a touch screen) and Android have no desktop app.
  if (/iPhone|iPad|Android/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return null;
  if (platform === "macOS" || /Macintosh|Mac OS X/.test(ua)) return "mac";
  if (platform === "Windows" || /Windows/.test(ua)) return "windows";
  if (platform === "Linux" || /Linux|X11/.test(ua)) return "linux";
  return null;
}
const never = () => () => {};

/**
 * The download page's main button: the file for the visitor's own computer, so it starts with one click
 * (docs/product/web.md#website). Read in the browser (the page is the same for everyone and cached), so it shows only
 * once the browser said which system it runs on; phones and unknown systems get the per-system buttons below only.
 * The processor is told apart where the browser shares it (Chromium's client hints): Windows on Arm, and Intel Macs.
 * Without it a Mac gets the Apple silicon app (Safari and Firefox don't say; every Mac sold since 2023 has Apple
 * silicon), and Windows the x64 one.
 */
export function DownloadForThisComputer({ labels }: { labels: { mac: string; macIntel: string; windows: string; windowsArm: string; linux: string } }) {
  const os = useSyncExternalStore(never, systemNow, () => null);
  const [processor, setProcessor] = useState<string | undefined>();
  useEffect(() => {
    if (os !== "windows" && os !== "mac") return;
    let live = true;
    hintsOf()
      ?.getHighEntropyValues?.(["architecture"])
      .then(
        (h) => live && setProcessor(h.architecture),
        () => undefined,
      );
    return () => {
      live = false;
    };
  }, [os]);
  const system: { pkg: DownloadPackage; label: string } | null =
    os === "mac"
      ? processor === "x86"
        ? { pkg: "mac-intel", label: labels.macIntel }
        : { pkg: "mac", label: labels.mac }
      : os === "windows"
        ? processor === "arm"
          ? { pkg: "windows-arm", label: labels.windowsArm }
          : { pkg: "windows", label: labels.windows }
        : os === "linux"
          ? { pkg: "linux-appimage", label: labels.linux }
          : null;
  if (!system) return null;
  // Linux has several packages: the button goes to them on this page rather than guessing the distribution.
  if (system.pkg === "linux-appimage")
    return (
      <a href="#linux" className="site-btn">
        {system.label}
      </a>
    );
  return (
    <a href={`/download/${system.pkg}`} className="site-btn">
      {system.label}
    </a>
  );
}
