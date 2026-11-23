import type { Metadata } from "next";

import { AdminApp } from "@/components/admin/admin-app";

export const metadata: Metadata = { title: "Admin · NeuralGTR", robots: { index: false } };

export default function Page() {
  return <AdminApp />;
}
