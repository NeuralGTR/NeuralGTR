import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ModelInvitePage } from "@/components/share/model-invite-page";

// Where an invite link to a shared model leads (docs/product/sharing.md#shared-models): never listed by search engines.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.joinModels");
  return { title: t("metaTitle"), robots: { index: false, follow: false } };
}

export default function JoinModelsPage() {
  return <ModelInvitePage />;
}
