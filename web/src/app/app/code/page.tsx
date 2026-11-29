import type { Metadata } from "next";

import { ChatApp } from "@/components/chat/chat-app";

export const metadata: Metadata = {
  title: "Code · NeuralGTR",
  description:
    "NeuralGTR Code: a coding agent that works on your own computer, in NeuralGTR Desktop.",
};

export default function Code() {
  // The same shell as chats (components/chat/chat-app.tsx): Code in NeuralGTR Desktop, the page about it in a browser.
  return <ChatApp initialView="code" />;
}
