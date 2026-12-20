import { productMetadata, ProductPage } from "@/components/site/product-page";
import { BrowserScene } from "@/components/site/scenes";

export const generateMetadata = () => productMetadata("extension");

export default function ExtensionPage() {
  return <ProductPage id="extension" scene={<BrowserScene />} />;
}
