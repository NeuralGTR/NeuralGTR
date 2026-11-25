"use client";

import { useEffect, useState } from "react";

import { copyText } from "@/lib/secure-context";

import { CheckIcon, CopyIcon } from "./icons";

interface CopyButtonProps {
  text: string;
  label?: string;
  className?: string;
  showText?: boolean;
}

export function CopyButton({ text, label = "Copy", className = "", showText = false }: CopyButtonProps) {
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
      aria-label={copied ? "Copied" : label}
      title={copied ? "Copied" : label}
      className={`inline-flex items-center gap-1.5 ${className}`}
    >
      {copied ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
      {showText && <span>{copied ? "Copied" : label}</span>}
    </button>
  );
}
