import type { Metadata } from "next";
import { Suspense } from "react";

import { AuthPage } from "@/components/account/auth-page";

export const metadata: Metadata = { title: "Sign in · NeuralGTR", robots: { index: false } };

export default function LoginPage() {
  // useSearchParams (?next, ?reset, ?invite) reads the request, so it renders behind a boundary.
  return (
    <Suspense fallback={<div className="min-h-dvh bg-background" />}>
      <AuthPage />
    </Suspense>
  );
}
