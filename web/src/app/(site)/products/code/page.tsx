import { productMetadata, ProductPage, Shot } from "@/components/site/product-page";
import { Heading, Section } from "@/components/site/parts";
import { CodeScene } from "@/components/site/scenes";

export const metadata = productMetadata("code");

export default function CodePage() {
  return (
    <ProductPage id="code" scene={<CodeScene />}>
      <Section className="pt-0 sm:pt-0">
        <Heading eyebrow="The real thing" title="Every change, as a diff you can rewind.">
          Code in the desktop app: the session on the left, the changes it made on the right.
        </Heading>
        <div className="mt-10">
          <Shot light="/site/changes-light.png" dark="/site/changes-dark.png" alt="NeuralGTR Code showing a session and the diff of the files it changed" width={1600} height={1050} />
        </div>
      </Section>
    </ProductPage>
  );
}
