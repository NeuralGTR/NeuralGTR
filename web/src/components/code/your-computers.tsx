"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { offerToFragment } from "@/lib/pairing/channel";

/** A computer as app/api/account/computers lists it. */
interface Listed {
  id: string;
  name: string;
  platform: string;
  room: string;
  key: string;
  updatedAt: number;
}

type ListState =
  | { status: "loading" }
  | { status: "signed-out" }
  | { status: "ready"; computers: Listed[]; relay: boolean }
  | { status: "failed"; error: string };

const PLATFORM: Record<string, string> = {
  darwin: "Mac",
  win32: "Windows",
  linux: "Linux",
};

/**
 * Code → Your computers (docs/product/remote.md#pairing-through-your-account): the computers that listed themselves in
 * this account. Connecting opens the phone page with the computer's offer, which asks the computer; the computer shows
 * a native dialog before this browser gets anything.
 */
export function YourComputers() {
  const t = useTranslations("code.yourComputers");
  const format = useFormatter();
  const [s, setS] = useState<ListState>({ status: "loading" });
  useEffect(() => {
    let live = true;
    fetch("/api/account/computers", {
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    })
      .then(async (r) => {
        if (r.status === 401 || r.status === 404)
          return { status: "signed-out" } as const;
        if (!r.ok)
          return {
            status: "failed",
            error: t("loadFailed"),
          } as const;
        const v = (await r.json()) as { computers: Listed[]; relay: boolean };
        return {
          status: "ready",
          computers: v.computers,
          relay: v.relay,
        } as const;
      })
      .catch(
        () =>
          ({
            status: "failed",
            error: t("unreachable"),
          }) as const,
      )
      .then((next) => live && setS(next));
    return () => {
      live = false;
    };
  }, [t]);

  if (s.status === "loading")
    return <p className="text-sm text-muted">{t("lookingForYourComputers")}</p>;
  if (s.status === "signed-out")
    return (
      <p className="text-sm leading-6 text-muted">
        {t.rich("signInToSee", { link: (chunks) => <a
          href="/login"
          className="text-foreground underline underline-offset-2"
        >{chunks}</a> })}
      </p>
    );
  if (s.status === "failed")
    return <p className="text-sm text-muted">{s.error}</p>;
  if (!s.computers.length)
    return (
      <p className="text-sm leading-6 text-muted">
        {t.rich("noComputersInYour", { strong: (chunks) => <strong className="font-medium text-foreground">{chunks}</strong> })}
      </p>
    );
  return (
    <ul className="flex flex-col gap-2">
      {s.computers.map((c) => (
        <li
          key={c.id}
          className="flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3"
        >
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{c.name}</p>
            <p className="text-xs text-muted">
              {PLATFORM[c.platform] ?? c.platform} {t("listed", { value: format.dateTime(new Date(c.updatedAt), "short") })}
            </p>
          </div>
          <a
            href={`/pair#${offerToFragment({ room: c.room, desktopKey: c.key })}&via=account`}
            aria-disabled={!s.relay}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-full border border-border px-4 text-sm hover:bg-hover ${s.relay ? "" : "pointer-events-none opacity-50"}`}
          >
            {t("connect")}
          </a>
        </li>
      ))}
    </ul>
  );
}
