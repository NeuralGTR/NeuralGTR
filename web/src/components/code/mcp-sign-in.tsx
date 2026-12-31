"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";

import { signInMcp, type McpServerView } from "@/lib/agent/sessions";

type SignIn = { status: "idle" } | { status: "waiting" } | { status: "failed"; error: string };

/**
 * Sign in or out of a remote server (docs/product/code.md#signing-in-to-mcp-servers): the browser opens the
 * server's own sign-in page, and the desktop app keeps the token. `onDone` reloads the list.
 */
export function McpSignIn({ server, projectId, onDone, className = "" }: { server: McpServerView; projectId?: string; onDone: () => void; className?: string }) {
  const t = useTranslations("settings.mcp");
  const [state, setState] = useState<SignIn>({ status: "idle" });
  if (server.type !== "http") return null;
  const run = async (out: boolean) => {
    if (state.status === "waiting") return;
    setState({ status: "waiting" });
    try {
      await signInMcp(server.name, projectId, out);
      setState({ status: "idle" });
      onDone();
    } catch (e) {
      setState({ status: "failed", error: (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, "") });
    }
  };
  const link = "underline hover:text-foreground disabled:opacity-50";
  return (
    <span className={`flex flex-wrap items-center gap-x-2 text-xs text-muted ${className}`}>
      {state.status === "waiting" ? (
        <span>{t("finishSigningInIn")}</span>
      ) : server.signedIn ? (
        <>
          <span>{t("signedIn")}</span>
          <button type="button" className={link} onClick={() => void run(true)}>
            {t("signOut")}
          </button>
        </>
      ) : (
        <>
          {server.needsSignIn && <span className="text-danger">{t("needsYouToSign")}</span>}
          <button type="button" className={link} onClick={() => void run(false)}>
            {t("signIn")}{server.needsSignIn ? "" : t("ifTheServerUses")}
          </button>
        </>
      )}
      {state.status === "failed" && <span className="basis-full text-danger">{state.error}</span>}
    </span>
  );
}
