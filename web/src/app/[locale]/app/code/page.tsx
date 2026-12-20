import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ChatApp } from "@/components/chat/chat-app";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("pages.appCode");
  return {
    title: t("metaTitle"),
    description: t("metaDescription"),
  };
}

export default function Code() {
  // The same shell as chats (components/chat/chat-app.tsx): Code in NeuralGTR Desktop, the page about it in a browser.
  return <ChatApp initialView="code" />;
}
