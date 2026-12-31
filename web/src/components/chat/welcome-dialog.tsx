"use client";

import { useTranslations } from "next-intl";
import type { ComponentType } from "react";

import { BoltIcon, HeartIcon, LogoMark, MonitorIcon, ShieldIcon, type IconProps } from "@/components/ui/icons";
import { Modal } from "@/components/ui/modal";

interface Point {
  title: string;
  text: string;
  icon: ComponentType<IconProps>;
}

/** The first-run welcome (docs/product/web.md#welcome): what NeuralGTR stands for, shown once per device. */
export function WelcomeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useTranslations("chat.welcomeDialog");
  // Only promises docs/product/direction.md marks true.
  const POINTS: Point[] = [
    { title: t("points.private"), text: t("points.privateText"), icon: ShieldIcon },
    { title: t("points.anyModel"), text: t("points.anyModelText"), icon: MonitorIcon },
    { title: t("points.realWork"), text: t("points.realWorkText"), icon: BoltIcon },
    { title: t("points.free"), text: t("points.freeText"), icon: HeartIcon },
  ];
  return (
    <Modal open={open} onClose={onClose} title={t("welcomeToNeuralgtr")} hideTitle className="w-[min(27rem,calc(100vw-2rem))]">
      <div className="overflow-y-auto px-7 pt-8 pb-7">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-foreground text-background">
          <LogoMark size={24} />
        </span>
        <h2 className="mt-5 text-[22px] leading-tight font-semibold tracking-[-0.02em]">{t("welcomeToNeuralgtr")}</h2>
        <p className="mt-1.5 text-sm leading-6 text-muted">{t("yourPrivateAiWorkspace")}</p>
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
          {t("startChatting")}
        </button>
      </div>
    </Modal>
  );
}
