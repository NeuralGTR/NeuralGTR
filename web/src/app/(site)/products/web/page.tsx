import { productMetadata, ProductPage, Shot } from "@/components/site/product-page";
import { Heading, Section } from "@/components/site/parts";
import { SearchScene } from "@/components/site/scenes";

export const metadata = productMetadata("web");

export default function WebPage() {
  return (
    <ProductPage id="web" scene={<SearchScene />}>
      <Section className="pt-0 sm:pt-0">
        <Heading eyebrow="The real thing" title="The whole app, in a browser tab.">
          The same chat, settings and features as the desktop app.
        </Heading>
        <div className="mt-10">
          <Shot light="/site/chat.png" alt="The NeuralGTR chat in a browser" width={1600} height={1000} />
        </div>
      </Section>
    </ProductPage>
  );
}
