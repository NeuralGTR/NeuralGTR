"use client";

import { useTranslations } from "next-intl";
import { useEffect, useReducer, useRef, useState } from "react";

import { botCheckToken, botCheckTransition, startBotCheck } from "@/lib/accounts/bot-check-machine";

import { Button, Notice } from "./ui";

interface Turnstile {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** How long the script may take before the page says it didn't load (a blocker can leave it hanging). */
const LOAD_TIMEOUT_MS = 15_000;

let loading: Promise<Turnstile> | null = null;

/** Cloudflare's script, loaded once per page and only where the bot check is shown. A failed load can be tried again. */
function loadTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("no turnstile")));
    script.onerror = () => {
      script.remove();
      loading = null;
      reject(new Error("load failed"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

/**
 * The bot check on sign-up and "Forgot password?" (docs/product/accounts.md#bot-check): draws Cloudflare's Turnstile
 * widget and reports its token, or null while there is none. Bump `round` after a submit has used the token, and the
 * widget starts a new round.
 */
export function BotCheck({ siteKey, round, onToken }: { siteKey: string; round: number; onToken: (token: string | null) => void }) {
  const t = useTranslations("account.botCheck");
  const [state, dispatch] = useReducer(botCheckTransition, undefined, startBotCheck);
  const box = useRef<HTMLDivElement>(null);
  const [seenRound, setSeenRound] = useState(round);
  if (round !== seenRound) {
    setSeenRound(round);
    dispatch({ type: "reset" });
  }

  const token = botCheckToken(state);
  useEffect(() => onToken(token), [token, onToken]);

  useEffect(() => {
    const attempt = state.attempt;
    let live = true;
    let widget: { api: Turnstile; id: string } | null = null;
    const timer = setTimeout(() => {
      if (live) dispatch({ type: "failed", attempt, reason: "load" });
    }, LOAD_TIMEOUT_MS);
    loadTurnstile()
      .then((api) => {
        clearTimeout(timer);
        if (!live || !box.current) return;
        const id = api.render(box.current, {
          sitekey: siteKey,
          action: "account",
          theme: "auto",
          size: "flexible",
          callback: (value: string) => dispatch({ type: "passed", attempt, token: value }),
          "expired-callback": () => dispatch({ type: "expired", attempt }),
          "timeout-callback": () => dispatch({ type: "expired", attempt }),
          "error-callback": () => {
            dispatch({ type: "failed", attempt, reason: "widget" });
            return true;
          },
        });
        widget = { api, id };
      })
      .catch(() => {
        clearTimeout(timer);
        if (live) dispatch({ type: "failed", attempt, reason: "load" });
      });
    return () => {
      live = false;
      clearTimeout(timer);
      if (widget) widget.api.remove(widget.id);
    };
  }, [state.attempt, siteKey]);

  return (
    <div className="flex flex-col gap-2">
      <div ref={box} className="min-h-[65px]" />
      {state.status === "failed" && (
        <>
          <Notice>{state.reason === "load" ? t("didntLoad") : t("didntWork")}</Notice>
          <Button onClick={() => dispatch({ type: "reset" })} className="self-start">
            {t("tryAgain")}
          </Button>
        </>
      )}
    </div>
  );
}
