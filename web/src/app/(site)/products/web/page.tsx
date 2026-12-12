import { useTranslations } from "next-intl";
import { productMetadata, ProductPage } from "@/components/site/product-page";
import { FeatureRow, Section } from "@/components/site/parts";
import { Screen } from "@/components/site/screen";

export const generateMetadata = () => productMetadata("web");

export default function WebPage() {
  const t = useTranslations("site.productsWeb");
  return (
    <ProductPage id="web">
      <Section className="pt-0 sm:pt-0">
        <FeatureRow title={t("theWholeAppIn")} screen={<Screen name="phone" />}>
          <p>{t("theSameChatSettings")}</p>
        </FeatureRow>
      </Section>
    </ProductPage>
  );
}
