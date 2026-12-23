/** NeuralGTR Code inside another editor (docs/product/code.md#in-your-editor-ngtr-acp): what Settings → Code gives to copy. */

/** What each editor's own settings file wants for an agent of the Agent Client Protocol. Names and formats are theirs. */
const EDITORS = [
  { id: "zed", name: "Zed", file: "settings.json", config: { agent_servers: { NeuralGTR: { type: "custom", command: "ngtr", args: ["acp"], env: {} } } } },
  { id: "jetbrains", name: "JetBrains", file: "~/.jetbrains/acp.json", config: { agent_servers: { NeuralGTR: { command: "ngtr", args: ["acp"] } } } },
] as const;

export interface EditorSetup {
  id: (typeof EDITORS)[number]["id"];
  name: string;
  file: string;
  /** What goes in the file. */
  text: string;
}

export const EDITOR_SETUPS: EditorSetup[] = EDITORS.map(({ config, ...e }) => ({ ...e, text: JSON.stringify(config, null, 2) }));
