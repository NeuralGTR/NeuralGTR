import type { Metadata } from "next";
import { Suspense } from "react";

import { LinkDesktop } from "@/components/account/link-desktop";

export const metadata: Metadata = { title: "Sign in to NeuralGTR Desktop", robots: { index: false, follow: false } };

export default function LinkPage() {
  // useSearchParams (the app's port, state and challenge) reads the request, so it renders behind a boundary.
  return (
    <Suspense fallback={<div className="min-h-dvh bg-background" />}>
      <LinkDesktop />
    </Suspense>
  );
}
