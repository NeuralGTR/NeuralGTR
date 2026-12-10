import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AnywherePage } from "@/components/pairing/anywhere-page";

// Where a computer's Local Anywhere code leads (docs/product/local-anywhere.md): never listed by search engines.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.pairModels");
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

export default function PairModelsPage() {
  return <AnywherePage />;
}
