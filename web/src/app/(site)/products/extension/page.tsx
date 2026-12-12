import { productMetadata, ProductPage } from "@/components/site/product-page";

export const generateMetadata = () => productMetadata("extension");

export default function ExtensionPage() {
  return <ProductPage id="extension" />;
}
