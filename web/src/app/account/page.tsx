import type { Metadata } from "next";

import { AccountPage } from "@/components/account/account-page";

export const metadata: Metadata = { title: "Account · NeuralGTR", robots: { index: false } };

export default function Page() {
  return <AccountPage />;
}
