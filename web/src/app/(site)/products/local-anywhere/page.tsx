import { productMetadata, ProductPage } from "@/components/site/product-page";
import { AnywhereScene } from "@/components/site/scenes";

export const generateMetadata = () => productMetadata("local-anywhere");

export default function LocalAnywherePage() {
  return <ProductPage id="local-anywhere" scene={<AnywhereScene />} />;
}
