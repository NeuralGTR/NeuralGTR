import type { Metadata } from "next";

import { PhoneApp } from "@/components/pairing/phone-app";

// A paired phone's view of NeuralGTR Code on the computer (docs/product/phone.md): never listed by search engines.
export const metadata: Metadata = {
  title: "NeuralGTR on your phone",
  robots: { index: false, follow: false },
};

export default function PairPage() {
  return <PhoneApp />;
}
