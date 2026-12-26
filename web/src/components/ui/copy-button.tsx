"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { copyText } from "@/lib/secure-context";

import { CheckIcon, CopyIcon } from "./icons";

interface CopyButtonProps {
  text: string;
  label?: string;
  className?: string;
  showText?: boolean;
}

export function CopyButton({ text, label, className = "", showText = false }: CopyButtonProps) {
  const tr = useTranslations("ui.copyButton");
  const name = label ?? tr("copy");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);

  return (
    <button
      type="button"
      onClick={() => copyText(text).then(() => setCopied(true), () => {})}
      aria-label={copied ? tr("copied") : name}
      title={copied ? tr("copied") : name}
      className={`inline-flex items-center gap-1.5 ${className}`}
    >
      {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
      {showText && <span>{copied ? tr("copied") : name}</span>}
    </button>
  );
}
