import { productMetadata, ProductPage } from "@/components/site/product-page";
import { TerminalScene } from "@/components/site/scenes";

export const metadata = productMetadata("cli");

export default function CliPage() {
  return <ProductPage id="cli" scene={<TerminalScene />} />;
}
