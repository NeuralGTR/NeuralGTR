import { useTranslations } from "next-intl";
import type { Metadata } from "next";
import { getLocale } from "next-intl/server";

import { LegalPage } from "@/components/site/legal";
import { sitePageMetadata } from "@/components/site/seo";
import type { Locale } from "@/messages";

export async function generateMetadata(): Promise<Metadata> {
  return sitePageMetadata("/terms", (await getLocale()) as Locale);
}

export default function TermsPage() {
  const t = useTranslations("site.legal.terms");
  return (
    <LegalPage
      page="terms"
      title={t("title")}
      intro={t("intro")}
      sections={[
        { title: t("s1.title"), body: t("s1.body") },
        { title: t("s2.title"), body: t("s2.body") },
        { title: t("s3.title"), body: t("s3.body") },
        { title: t("s4.title"), body: t("s4.body") },
        { title: t("s5.title"), body: t("s5.body") },
        { title: t("s6.title"), body: t("s6.body") },
        { title: t("s7.title"), body: t("s7.body") },
        { title: t("s8.title"), body: t("s8.body") },
        { title: t("s9.title"), body: t("s9.body") },
        { title: t("s10.title"), body: t("s10.body") },
        { title: t("s11.title"), body: t("s11.body") },
        { title: t("s12.title"), body: t("s12.body") },
        { title: t("s13.title"), body: t("s13.body") },
      ]}
    />
  );
}
