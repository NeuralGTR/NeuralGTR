import { productMetadata, ProductPage } from "@/components/site/product-page";

export const generateMetadata = () => productMetadata("phone");

export default function PhonePage() {
  return <ProductPage id="phone" />;
}
