import { useTranslations } from "next-intl";
import { productMetadata, ProductPage } from "@/components/site/product-page";
import { Heading, Section } from "@/components/site/parts";
import { HeroScene, LocalModelScene } from "@/components/site/scenes";

export const generateMetadata = () => productMetadata("desktop");

export default function DesktopPage() {
  const t = useTranslations("site.productsDesktop");
  return (
    <ProductPage id="desktop" scene={<LocalModelScene />}>
      <Section className="pt-0 sm:pt-0">
        <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.25fr]">
          <Heading eyebrow={t("offline")} title={t("turnTheWiFi")}>
            {t("withALocalModel")}
          </Heading>
          <HeroScene />
        </div>
      </Section>
    </ProductPage>
  );
}
