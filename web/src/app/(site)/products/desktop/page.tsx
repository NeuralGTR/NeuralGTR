import { useTranslations } from "next-intl";
import { productMetadata, ProductPage } from "@/components/site/product-page";
import { FeatureRow, Section } from "@/components/site/parts";
import { Screen } from "@/components/site/screen";

export const generateMetadata = () => productMetadata("desktop");

export default function DesktopPage() {
  const t = useTranslations("site.productsDesktop");
  return (
    <ProductPage id="desktop" screen="models">
      <Section className="pt-0 sm:pt-0">
        <FeatureRow title={t("turnTheWiFi")} screen={<Screen name="documents" />}>
          <p>{t("withALocalModel")}</p>
        </FeatureRow>
      </Section>
    </ProductPage>
  );
}
