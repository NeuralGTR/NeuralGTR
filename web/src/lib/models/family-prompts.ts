import type { ModelInfo } from "@/lib/chat/api-client";
import { modelName } from "@/lib/models/providers";

/** Where a prompt is for: the chat, or NeuralGTR Code's agent. */
export type PromptPlace = "chat" | "code";

/**
 * Notes for one model family, added after the shared prompt of chats and of Code (docs/product/web.md#model-identity,
 * docs/product/desktop.md#prompts-per-model-family). The shared prompts are written for every model; a family gets a
 * note here only when a probe shows a slip that family alone makes and the shared wording can't fix. Each note says
 * which probe found it, and `where` limits it to the chat or Code when the slip shows only there. Matched on the
 * model's name, so a family's note also reaches it through the user's own provider.
 */
const FAMILY_NOTES: { name: RegExp; where?: PromptPlace; note: string }[] = [
  // Probe 2026-11-26 (chat): 2 of 3 unrelated answers ("What is 17 * 23?") opened with its name and id, also after the
  // identity block said not to mention it unless asked, and asked which model it was it searched the web (2 of 4).
  // Probe 2026-11-26 (Code): asked which model it was, it answered through tools in 4 of 6 runs (echo in run_command,
  // reading AGENTS.md). Gemma, Qwen and Mistral did none of these.
  {
    name: /gpt-oss/i,
    note: "Start every reply with the answer itself. Never open with your name, model id, the date or the user's location unless the user asked for them. Questions about yourself are answered from this prompt, never with a tool call (a web search, a command, reading a file).",
  },
  // Probe 2026-11-26 (Code, the shared prompt already saying to report only what tool calls did): in 3 of 5 runs it put
  // another call's value in an argument (read_file and edit_file with path "pytest -q", limit 120000), and in 1 of 2
  // renames it committed unasked with git commit in run_command. gpt-oss, Gemma and Qwen did neither.
  {
    name: /mistral|ministral|devstral|magistral/i,
    where: "code",
    note: "Fill each tool call's arguments for that tool alone: path is always a file or folder in the project, never a command, and a value from another call never belongs there. Send several calls only when each is complete on its own. Never run git commit (in run_command or otherwise) unless the user asked for a commit.",
  },
];

/** The notes for this model's family in a place, or "" for a model that needs none. */
export function familyNotes(model: ModelInfo | string, where: PromptPlace): string {
  const name = modelName(typeof model === "string" ? model : model.id);
  return FAMILY_NOTES.filter((f) => f.name.test(name) && (!f.where || f.where === where))
    .map((f) => f.note)
    .join(" ");
}
