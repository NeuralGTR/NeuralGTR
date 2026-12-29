import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PhoneApp } from "@/components/pairing/phone-app";

// A paired phone's view of NeuralGTR Code on the computer (docs/product/phone.md): never listed by search engines.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.pair");
  return {
    title: t("metaTitle"),
    robots: { index: false, follow: false },
  };
}

export default function PairPage() {
  return <PhoneApp />;
}
