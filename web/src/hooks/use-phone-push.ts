"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { PushReply, PushRequest } from "@/lib/pairing/pairing";
import { translator } from "@/lib/i18n/core";
import { startPush, transition, type PushEffect, type PushEvent, type PushUnsupported } from "@/lib/pairing/push-machine";

/** The service worker that shows the computer's messages, registered for the phone page only. */
const WORKER = "/pair-sw.js";
const SCOPE = "/pair";

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
const installed = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;

function support(): "ok" | PushUnsupported {
  // Service workers, Notification and PushManager are secure-context only (web/AGENTS.md#plain-http-pages).
  if (!window.isSecureContext) return "insecure";
  if (isIos() && !installed()) return "install";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "no-push";
  return "ok";
}

const current = async () => (await navigator.serviceWorker.getRegistration(SCOPE))?.pushManager.getSubscription() ?? null;

const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function sameKey(sub: PushSubscription, key: string): boolean {
  const have = sub.options.applicationServerKey;
  if (!have) return false;
  const b = new Uint8Array(have);
  const want = unb64(key);
  return b.length === want.length && b.every((v, i) => v === want[i]);
}

/** Runs one effect against the browser and the computer, and says how it ended. */
async function runEffect(effect: PushEffect, ask: (req: PushRequest) => Promise<PushReply>): Promise<PushEvent> {
  const t = translator("pairing");
  const attempt = effect.attempt;
  try {
    if (effect.type === "subscribe") {
      const permission = await Notification.requestPermission();
      if (permission === "denied") return { type: "denied", attempt };
      if (permission !== "granted") return { type: "failed", attempt, error: t("phone.notificationsDenied") };
      const reg = await navigator.serviceWorker.register(WORKER, { scope: SCOPE });
      await navigator.serviceWorker.ready;
      const key = await ask({ push: "key" });
      if (key.push !== "key") throw new Error(key.push === "error" ? key.error : "Your computer gave no key.");
      let sub = await reg.pushManager.getSubscription();
      // A subscription made with another pairing's key can't take this computer's messages.
      if (sub && !sameKey(sub, key.key)) {
        await sub.unsubscribe();
        sub = null;
      }
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64(key.key) });
      const { p256dh, auth } = sub.toJSON().keys ?? {};
      if (!p256dh || !auth) throw new Error("This browser's subscription has no keys.");
      const saved = await ask({ push: "subscribe", endpoint: sub.endpoint, p256dh, auth });
      if (saved.push !== "saved") throw new Error(saved.push === "error" ? saved.error : "Your computer didn't save it.");
      return { type: "done", attempt, on: saved.on };
    }
    const saved = await ask({ push: "off" });
    if (saved.push === "error") throw new Error(saved.error);
    await (await current())?.unsubscribe();
    return { type: "done", attempt, on: false };
  } catch (e) {
    return { type: "failed", attempt, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Notifications for the paired phone (docs/product/phone.md#notifications): the driver of lib/pairing/push-machine.ts.
 * `ask` sends a request to the computer over the pairing's channel and resolves with its answer (or rejects on a timeout).
 */
export function usePhonePush(ask: (req: PushRequest) => Promise<PushReply>) {
  const [state, setState] = useState(startPush);
  // The machine's state for the driver, moved in the same call as the event, so a second tap before the next render
  // finds the work already claimed.
  const machine = useRef(state);

  const step = useCallback(
    function step(e: PushEvent) {
      const r = transition(machine.current, e);
      if (r.state === machine.current) return;
      machine.current = r.state;
      setState(r.state);
      for (const effect of r.effects) void runEffect(effect, ask).then(step);
    },
    [ask],
  );

  useEffect(() => {
    let gone = false;
    void (async () => {
      const s = support();
      if (s !== "ok") return step({ type: "checked", support: s, permission: "unknown", subscribed: false });
      const sub = await current().catch(() => null);
      if (!gone) step({ type: "checked", support: "ok", permission: Notification.permission, subscribed: !!sub });
    })();
    return () => {
      gone = true;
    };
  }, [step]);

  return {
    state,
    enable: useCallback(() => step({ type: "enable" }), [step]),
    disable: useCallback(() => step({ type: "disable" }), [step]),
  };
}
