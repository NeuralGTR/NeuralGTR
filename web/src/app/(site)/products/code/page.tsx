import { useTranslations } from "next-intl";
import { productMetadata, ProductPage } from "@/components/site/product-page";
import { Heading, Section } from "@/components/site/parts";
import { Screen } from "@/components/site/screen";

export const generateMetadata = () => productMetadata("code");

export default function CodePage() {
  const t = useTranslations("site.productsCode");
  return (
    <ProductPage id="code" screen="code">
      <Section className="pt-0 sm:pt-0">
        <Heading title={t("everyChangeAsA")}>{t("codeInTheDesktop")}</Heading>
        <div className="mt-12">
          <Screen name="changes" />
        </div>
      </Section>
    </ProductPage>
  );
}
