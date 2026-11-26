"use client";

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
            error: "Couldn't load your computers. Try again later.",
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
            error: "Couldn't reach the server. Check your connection.",
          }) as const,
      )
      .then((next) => live && setS(next));
    return () => {
      live = false;
    };
  }, []);

  if (s.status === "loading")
    return <p className="text-sm text-muted">Looking for your computers…</p>;
  if (s.status === "signed-out")
    return (
      <p className="text-sm leading-6 text-muted">
        <a
          href="/login"
          className="text-foreground underline underline-offset-2"
        >
          Sign in
        </a>{" "}
        to see the computers in your account, or pair with a code as below.
      </p>
    );
  if (s.status === "failed")
    return <p className="text-sm text-muted">{s.error}</p>;
  if (!s.computers.length)
    return (
      <p className="text-sm leading-6 text-muted">
        No computers in your account yet. In NeuralGTR Desktop, signed in to
        this account, turn on{" "}
        <strong className="font-medium text-foreground">
          Settings → Code → Phones and browsers → Connect through your account
        </strong>
        .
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
              {PLATFORM[c.platform] ?? c.platform} · listed{" "}
              {new Date(c.updatedAt).toLocaleDateString()}
            </p>
          </div>
          <a
            href={`/pair#${offerToFragment({ room: c.room, desktopKey: c.key })}&via=account`}
            aria-disabled={!s.relay}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-full border border-border px-4 text-sm hover:bg-hover ${s.relay ? "" : "pointer-events-none opacity-50"}`}
          >
            Connect
          </a>
        </li>
      ))}
    </ul>
  );
}
