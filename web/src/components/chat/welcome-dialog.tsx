"use client";

import type { ComponentType } from "react";

import { BoltIcon, GlobeIcon, HeartIcon, LinkIcon, LogoMark, MonitorIcon, ShieldIcon, type IconProps } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";

/** Set once the welcome has been closed on this device. */
export const WELCOME_KEY = "neuralgtr.welcome";
/** Set once the desktop app's "where should your chats run?" has been answered (its own key, so earlier installs see it once too). */
export const SETUP_KEY = "neuralgtr.setup";

/** Where the desktop app's first chats run: a model on this computer, the user's own key, or our hosted models. */
export type Route = "local" | "key" | "hosted";

interface Point {
  title: string;
  text: string;
  icon: ComponentType<IconProps>;
}

// Only promises docs/product/direction.md marks true.
const POINTS: Point[] = [
  {
    title: "Private",
    text: "No account needed: your chats stay in this browser, or sync encrypted to your account. We don’t train on them.",
    icon: ShieldIcon,
  },
  {
    title: "Any model",
    text: "Run one on your own computer in the desktop app, use your own key for any provider, or pick a hosted one. You always see where a chat goes.",
    icon: MonitorIcon,
  },
  { title: "Does real work", text: "Files, web search, memory, charts and code, with whichever model you choose.", icon: BoltIcon },
  { title: "Free", text: "No paid plan, no ads and no selling data. Kept going by the people who use it.", icon: HeartIcon },
];

// The desktop app's first question (docs/product/desktop.md#first-run). Every line about where data goes is one
// docs/product/direction.md marks true.
const ROUTES: { route: Route; title: string; tag?: string; text: string; icon: ComponentType<IconProps> }[] = [
  {
    route: "local",
    title: "On this computer",
    tag: "Recommended",
    text: "Download a free open model (from 2.5 GB) and run it here. Nothing you send leaves your computer, and it works offline.",
    icon: MonitorIcon,
  },
  {
    route: "key",
    title: "With your own API key",
    text: "OpenAI, Anthropic, Gemini, OpenRouter or any OpenAI-compatible server. Chats go to that provider, under its terms.",
    icon: LinkIcon,
  },
  {
    route: "hosted",
    title: "NeuralGTR's hosted models",
    text: "Start right away with open models on our servers, free and with no account. Chats are sent there to be answered; we don't train on them or log their text.",
    icon: GlobeIcon,
  },
];

interface WelcomeDialogProps {
  open: boolean;
  onClose: () => void;
  /** In the desktop app: ask where chats should run instead of the browser welcome. */
  onChoose?: (route: Route) => void;
}

/** The first-run welcome (docs/product/web.md#welcome): what NeuralGTR stands for, shown once per device. */
export function WelcomeDialog({ open, onClose, onChoose }: WelcomeDialogProps) {
  if (onChoose)
    return (
      <Modal open={open} onClose={() => onChoose("hosted")} title="Where should your chats run?" hideTitle className="w-[min(30rem,calc(100vw-2rem))]">
        <div className="overflow-y-auto px-7 pt-8 pb-7">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-foreground text-background">
            <LogoMark size={24} />
          </span>
          <h2 className="mt-5 text-[22px] leading-tight font-semibold tracking-[-0.02em]">Where should your chats run?</h2>
          <p className="mt-1.5 text-sm leading-6 text-muted">
            NeuralGTR works with any model. Pick where to start; the model menu under the message box always shows where a chat
            goes, and you can switch at any time.
          </p>
          <div className="mt-6 flex flex-col gap-2.5">
            {ROUTES.map((r, i) => (
              <button
                key={r.route}
                type="button"
                onClick={() => onChoose(r.route)}
                data-autofocus={i === 0 ? true : undefined}
                className={`animate-fade-up flex gap-3.5 rounded-2xl border p-4 text-left transition-colors hover:bg-hover ${
                  i === 0 ? "border-foreground/40" : "border-border"
                }`}
                style={{ animationDelay: `${80 + i * 60}ms` }}
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface">
                  <r.icon size={17} />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {r.title}
                    {r.tag && <span className="rounded-full bg-foreground px-2 py-px text-[10.5px] leading-4 text-background">{r.tag}</span>}
                  </span>
                  <span className="mt-0.5 text-[13px] leading-5 text-muted">{r.text}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </Modal>
    );
  return (
    <Modal open={open} onClose={onClose} title="Welcome to NeuralGTR" hideTitle className="w-[min(27rem,calc(100vw-2rem))]">
      <div className="overflow-y-auto px-7 pt-8 pb-7">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-foreground text-background">
          <LogoMark size={24} />
        </span>
        <h2 className="mt-5 text-[22px] leading-tight font-semibold tracking-[-0.02em]">Welcome to NeuralGTR</h2>
        <p className="mt-1.5 text-sm leading-6 text-muted">Your private AI workspace, for every model.</p>
        <ul className="mt-6 flex flex-col gap-4">
          {POINTS.map((p, i) => (
            <li key={p.title} className="animate-fade-up flex gap-3.5" style={{ animationDelay: `${80 + i * 60}ms` }}>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface">
                <p.icon size={17} />
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium">{p.title}</span>
                <span className="text-[13px] leading-5 text-muted">{p.text}</span>
              </span>
            </li>
          ))}
        </ul>
        <button
          type="button"
          onClick={onClose}
          data-autofocus
          className="mt-7 h-11 w-full rounded-full bg-accent text-sm font-medium text-accent-foreground transition-opacity hover:opacity-85"
        >
          Start chatting
        </button>
      </div>
    </Modal>
  );
}
