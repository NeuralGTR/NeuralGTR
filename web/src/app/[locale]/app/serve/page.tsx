import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ServeGate } from "@/components/pairing/serve-gate";

// Where `ngtr serve` lets a browser in (docs/product/remote.md#a-server-ngtr-serve): never listed by search engines.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.serve");
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

export default function ServePage() {
  return <ServeGate />;
}
