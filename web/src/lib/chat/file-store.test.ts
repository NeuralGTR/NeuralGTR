import { expect, it } from "vitest";

import type { ChatMessage, Project } from "@/types/chat";

import { keptFiles } from "./file-store";

const message = (id: string, more: object = {}) => ({ id, role: "user", content: "", ...more }) as ChatMessage;
const file = (id: string) => ({ attachments: [{ id }] });

it("keeps the files of every version of a message, not only of the one shown", () => {
  const older = [message("1", file("first")), message("2", { codeRun: { media: { id: "picture" } }, branches: { index: 1, tails: [[message("3", file("oldest"))], []] } })];
  const chat = { messages: [message("0", file("here")), message("4", { ...file("now"), branches: { index: 1, tails: [older, []] } })] };
  expect([...keptFiles([chat], [{ files: [{ id: "project" }] } as Project])].sort()).toEqual(["first", "here", "now", "oldest", "picture", "project"]);
});
