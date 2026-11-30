import { useTranslations } from "next-intl";
import { productMetadata, ProductPage, Shot } from "@/components/site/product-page";
import { Heading, Section } from "@/components/site/parts";
import { CodeScene } from "@/components/site/scenes";

export const generateMetadata = () => productMetadata("code");

export default function CodePage() {
  const t = useTranslations("site.productsCode");
  return (
    <ProductPage id="code" scene={<CodeScene />}>
      <Section className="pt-0 sm:pt-0">
        <Heading eyebrow={t("theRealThing")} title={t("everyChangeAsA")}>
          {t("codeInTheDesktop")}
        </Heading>
        <div className="mt-10">
          <Shot light="/site/changes-light.png" dark="/site/changes-dark.png" alt={t("neuralgtrCodeShowingA")} width={1600} height={925} />
        </div>
      </Section>
    </ProductPage>
  );
}
