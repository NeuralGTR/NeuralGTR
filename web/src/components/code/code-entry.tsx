"use client";

import type { ReactNode } from "react";

import { useDesktopBridge } from "@/lib/desktop/desktop-bridge";

import { CodeWorkspace } from "./code-workspace";

/** /code: the coding agent inside NeuralGTR Desktop, the page about it (`fallback`) in a browser. */
export function CodeEntry({ fallback }: { fallback: ReactNode }) {
  return useDesktopBridge() ? <CodeWorkspace /> : fallback;
}
