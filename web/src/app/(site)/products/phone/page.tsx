import { productMetadata, ProductPage } from "@/components/site/product-page";
import { PhoneScene } from "@/components/site/scenes";

export const generateMetadata = () => productMetadata("phone");

export default function PhonePage() {
  return <ProductPage id="phone" scene={<PhoneScene />} />;
}
