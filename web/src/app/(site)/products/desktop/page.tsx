import { productMetadata, ProductPage } from "@/components/site/product-page";
import { Heading, Section } from "@/components/site/parts";
import { HeroScene, LocalModelScene } from "@/components/site/scenes";

export const metadata = productMetadata("desktop");

export default function DesktopPage() {
  return (
    <ProductPage id="desktop" scene={<LocalModelScene />}>
      <Section className="pt-0 sm:pt-0">
        <div className="grid items-center gap-12 lg:grid-cols-[1fr_1.25fr]">
          <Heading eyebrow="Offline" title="Turn the Wi-Fi off. It still answers.">
            With a local model, your chat goes to the model on your own computer and nowhere else. Documents, charts and memory
            all work without the network; only what you ask for online, like web search, goes out.
          </Heading>
          <HeroScene />
        </div>
      </Section>
    </ProductPage>
  );
}
