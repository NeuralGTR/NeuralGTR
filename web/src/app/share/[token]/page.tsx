import type { Metadata } from "next";
import { Suspense } from "react";

import { SharedLinkPage } from "@/components/share/shared-link-page";

// A read-only shared chat (docs/product/sharing.md#read-only-link): never listed by search engines.
export const metadata: Metadata = { title: "Shared chat · NeuralGTR", robots: { index: false, follow: false } };

export default function SharePage() {
  // The token is read in the browser (useParams), so the page renders behind a boundary.
  return (
    <Suspense fallback={<div className="min-h-dvh bg-background" />}>
      <SharedLinkPage />
    </Suspense>
  );
}
