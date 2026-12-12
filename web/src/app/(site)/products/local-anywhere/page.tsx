import { productMetadata, ProductPage } from "@/components/site/product-page";

export const generateMetadata = () => productMetadata("local-anywhere");

export default function LocalAnywherePage() {
  return <ProductPage id="local-anywhere" screen="models" />;
}
