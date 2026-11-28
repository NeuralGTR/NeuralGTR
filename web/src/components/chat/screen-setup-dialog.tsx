"use client";

import { useEffect, useReducer } from "react";

import { desktopCall, onDesktopEvent } from "@/lib/desktop/desktop-bridge";
import { SETUP_EVENT } from "@/lib/desktop/screen";
import { CLOSED, allSet, canRestart, readPermissions, steps, transition, type Pane, type Step } from "@/lib/desktop/screen-setup-machine";
import { secondaryBtn } from "@/components/chat/settings-controls";
import { CheckIcon, RefreshIcon } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";

const primaryBtn = "rounded-full bg-foreground px-4 py-2 text-sm font-medium whitespace-nowrap text-background disabled:opacity-50";
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, "");

/**
 * Screen control's setup on macOS (docs/product/desktop.md#screen-control): Accessibility and Screen Recording, each
 * with its state and a button to the right System Settings pane, then a clean restart when macOS needs one (instead of
 * its own Quit & Reopen). Opened by the main process when a screen tool finds a permission missing, or from Settings.
 * Mounted once in the app.
 */
export function ScreenSetupDialog() {
  const [state, dispatch] = useReducer(transition, CLOSED);
  const open = state.status === "open";
  const done = allSet(state);

  useEffect(() => {
    const show = (data?: unknown) => dispatch({ type: "show", perms: readPermissions(data) ?? undefined });
    const fromSettings = () => show();
    window.addEventListener(SETUP_EVENT, fromSettings);
    const off = onDesktopEvent("screen:setup", show);
    return () => {
      window.removeEventListener(SETUP_EVENT, fromSettings);
      off();
    };
  }, []);

  // While it's open (and not finished), check again every moment and as soon as the user comes back from Settings.
  useEffect(() => {
    if (!open || done) return;
    let live = true;
    const check = () =>
      void desktopCall("screen:permissions").then(
        (v) => {
          const perms = readPermissions(v);
          if (live) dispatch(perms ? { type: "checked", perms } : { type: "failed", error: "NeuralGTR couldn't read the permissions." });
        },
        (e: unknown) => live && dispatch({ type: "failed", error: errorText(e) }),
      );
    check();
    const timer = setInterval(check, 1500);
    window.addEventListener("focus", check);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [open, done]);

  if (state.status === "closed") return null;
  if (state.status === "restarting")
    return (
      <Modal open onClose={() => {}} title="Restarting NeuralGTR" className="w-[min(30rem,calc(100vw-2rem))]">
        <p className="px-6 pt-2 pb-6 text-sm text-muted">NeuralGTR will open again in a moment. Then ask it to use your screen again.</p>
      </Modal>
    );

  const goTo = (pane: Pane) => {
    dispatch({ type: "opened", pane });
    void desktopCall("screen:open-settings", { pane }).catch((e: unknown) => dispatch({ type: "failed", error: errorText(e) }));
  };
  const restart = () => {
    dispatch({ type: "restart" });
    void desktopCall("screen:restart").catch((e: unknown) => dispatch({ type: "failed", error: errorText(e) }));
  };

  return (
    <Modal open onClose={() => dispatch({ type: "close" })} title={done ? "Screen control is ready" : "Set up screen control"} className="w-[min(34rem,calc(100vw-2rem))]">
      <div className="flex flex-col gap-4 overflow-y-auto px-6 pt-2 pb-6">
        <p className="text-sm text-muted">
          {done
            ? "NeuralGTR can now see your screen and use your apps when you ask it to. Ask again in the chat."
            : "To see your screen and use your apps, NeuralGTR needs two permissions from macOS. It takes a minute, and you only do it once."}
        </p>
        <ol className="flex flex-col gap-2">
          {steps(state).map((step, i) => (
            <StepCard key={step.pane} n={i + 1} step={step} checking={state.perms === null} onOpen={() => goTo(step.pane)} />
          ))}
        </ol>
        {canRestart(state) && (
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-hover/40 p-4 sm:flex-row sm:items-center">
            <p className="flex-1 text-sm">
              macOS turns on Screen Recording after NeuralGTR restarts. If macOS offers <b>Quit &amp; Reopen</b>, choose <b>Later</b> and restart here instead: your chats and
              sessions are saved first.
            </p>
            <button type="button" className={`${primaryBtn} inline-flex items-center justify-center gap-1.5`} onClick={restart}>
              <RefreshIcon size={16} />
              Restart NeuralGTR
            </button>
          </div>
        )}
        {state.error && (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        )}
        <p className="text-xs text-muted">
          Screenshots go to the model you chose, only while it is using your screen. The screen&apos;s edges glow while it works; press Esc or Stop to end it.
          Password managers, terminals and System Settings stay off limits.
        </p>
        <div className="flex justify-end gap-2">
          {done ? (
            <button type="button" className={primaryBtn} onClick={() => dispatch({ type: "close" })} data-autofocus>
              Done
            </button>
          ) : (
            <button type="button" className={secondaryBtn} onClick={() => dispatch({ type: "close" })}>
              Not now
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}

function StepCard({ n, step, checking, onOpen }: { n: number; step: Step; checking: boolean; onOpen: () => void }) {
  const ok = step.status === "done";
  return (
    <li className={`flex items-center gap-3 rounded-xl border p-3 sm:p-4 ${ok ? "border-border/60" : "border-border"}`}>
      <span
        aria-hidden
        className={`flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${ok ? "bg-[var(--accent)] text-white" : "border border-border text-muted"}`}
      >
        {ok ? <CheckIcon size={16} /> : n}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium">{step.title}</p>
        <p className="text-xs text-muted">
          {ok ? "Allowed." : step.status === "restart" ? "Allowed: applies after a restart." : `${step.why} In System Settings, switch on NeuralGTR.`}
        </p>
      </div>
      {ok ? (
        <span className="text-xs font-medium text-muted">Done</span>
      ) : step.status === "restart" ? null : (
        <button type="button" className={`${secondaryBtn} shrink-0`} disabled={checking} onClick={onOpen}>
          Open Settings
        </button>
      )}
    </li>
  );
}
