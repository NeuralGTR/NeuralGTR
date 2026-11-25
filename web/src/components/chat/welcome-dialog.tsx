"use client";

import type { ComponentType } from "react";

import { ChatBubbleIcon, HeartIcon, LogoMark, ScaleIcon, ShieldIcon, type IconProps } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";

/** Set once the welcome has been closed on this device. */
export const WELCOME_KEY = "neuralgtr.welcome";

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
  { title: "Unbiased", text: "No slant. GTR takes no side on contested questions and gives each main view fairly.", icon: ScaleIcon },
  { title: "Low filtered", text: "Straight answers, no lectures. GTR isn’t trained to refuse.", icon: ChatBubbleIcon },
  { title: "Community driven", text: "Free, with no ads and no selling data. Kept going by the people who use it.", icon: HeartIcon },
];

interface WelcomeDialogProps {
  open: boolean;
  onClose: () => void;
}

/** The first-run welcome (docs/product/web.md#welcome): what NeuralGTR stands for, shown once per device. */
export function WelcomeDialog({ open, onClose }: WelcomeDialogProps) {
  return (
    <Modal open={open} onClose={onClose} title="Welcome to NeuralGTR" hideTitle className="w-[min(27rem,calc(100vw-2rem))]">
      <div className="overflow-y-auto px-7 pt-8 pb-7">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-foreground text-background">
          <LogoMark size={24} />
        </span>
        <h2 className="mt-5 text-[22px] leading-tight font-semibold tracking-[-0.02em]">Welcome to NeuralGTR</h2>
        <p className="mt-1.5 text-sm leading-6 text-muted">Your private AI workspace. GTR by default, or any model you bring.</p>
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
