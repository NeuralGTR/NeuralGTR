import { productMetadata, ProductPage } from "@/components/site/product-page";

export const generateMetadata = () => productMetadata("cli");

export default function CliPage() {
  return <ProductPage id="cli" />;
}
