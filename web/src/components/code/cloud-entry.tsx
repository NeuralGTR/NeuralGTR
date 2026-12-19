"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import dynamic from "next/dynamic";

import { Modal } from "@/components/ui/modal";
import { GlobeIcon } from "@/components/ui/icons";

// The cloud computer's screen loads only when it's opened (docs/product/web.md#loading-speed).
const CloudComputer = dynamic(() => import("./cloud-computer").then((m) => m.CloudComputer), { ssr: false });

/**
 * **New cloud computer** and its dialog (docs/product/cloud-coding.md#what-you-see), in the synced sessions' list and,
 * as a `row`, beside Open folder in the Code workspace. The dialog stays mounted once opened, so closing it keeps the
 * run's link; the screen says so.
 */
export function CloudEntry({ row = false }: { row?: boolean }) {
  const t = useTranslations("code.cloudComputer");
  const [open, setOpen] = useState(false);
  const [opened, setOpened] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpened(true);
          setOpen(true);
        }}
        className={
          row
            ? "flex min-h-10 items-center gap-3 rounded-lg px-3 text-sm font-medium hover:bg-hover"
            : "inline-flex min-h-11 w-full items-center justify-center rounded-full border border-border px-5 text-sm hover:bg-hover sm:w-auto"
        }
      >
        {row && <GlobeIcon size={17} />}
        {t("open")}
      </button>
      {opened && (
        <Modal open={open} onClose={() => setOpen(false)} title={t("title")} className="w-[min(36rem,calc(100vw-2rem))]">
          <div className="overflow-y-auto px-6 pt-2 pb-6 text-left">
            <CloudComputer />
          </div>
        </Modal>
      )}
    </>
  );
}
