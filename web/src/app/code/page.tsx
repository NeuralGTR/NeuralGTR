import type { Metadata } from "next";

import { CodeEntry } from "@/components/code/code-entry";
import { CodePage } from "@/components/code/code-page";

export const metadata: Metadata = {
  title: "Code · NeuralGTR",
  description:
    "NeuralGTR Code: a coding agent that works on your own computer, in NeuralGTR Desktop.",
};

export default function Code() {
  return <CodeEntry fallback={<CodePage />} />;
}
