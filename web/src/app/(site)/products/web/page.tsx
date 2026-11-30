import { useTranslations } from "next-intl";
import { productMetadata, ProductPage, Shot } from "@/components/site/product-page";
import { Heading, Section } from "@/components/site/parts";
import { SearchScene } from "@/components/site/scenes";

export const generateMetadata = () => productMetadata("web");

export default function WebPage() {
  const t = useTranslations("site.productsWeb");
  return (
    <ProductPage id="web" scene={<SearchScene />}>
      <Section className="pt-0 sm:pt-0">
        <Heading eyebrow={t("theRealThing")} title={t("theWholeAppIn")}>
          {t("theSameChatSettings")}
        </Heading>
        <div className="mt-10">
          <Shot light="/site/chat.png" alt={t("theNeuralgtrChatIn")} width={1600} height={1000} />
        </div>
      </Section>
    </ProductPage>
  );
}
