/**
 * What runs behind the app's window, in the order it starts: the bundled programs, NeuralGTR Code's calls, the keychain,
 * the account, local models and the agent host. Used by the Electron app (src/main.ts) and the native app's host
 * (src/app-host/main.ts).
 */

import path from "node:path";
import { fileURLToPath } from "node:url";

import { app } from "electron";

import { installAccount } from "./account.js";
import { installPlan } from "./chatgpt-plan.js";
import { installAgentHost, type Work } from "./code/agent-host.js";
import { installElsewhere } from "./code/elsewhere-ipc.js";
import { installFilePreview } from "./code/file-preview.js";
import { installCodeHost, project, stopAllCommands } from "./code/host.js";
import { useScreenControl } from "./code/screen.js";
import { useTerminalService } from "./code/terminal-service.js";
import { useRipgrep, useSandboxHelper } from "./code/tools.js";
import { installKeepAwake, setWorking } from "./keep-awake.js";
import { startKeychain } from "./keychain.js";
import { installLocalModels, stopLocalModels } from "./local-models.js";
import type { WebServer } from "./web-server.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/** A program shipped in the app's resources, or built into build/bin/ while developing. */
const program = (name: string) => path.join(...(app.isPackaged ? [process.resourcesPath] : [here, "..", "build"]), "bin", process.platform === "win32" ? `${name}.exe` : name);

export interface Window {
  /** Brings the chats forward (a sign-in came back, a local model asks something). */
  showMain(): void;
  /** Brings a Code session forward, or the app. */
  showSession(session?: string): void;
  /** What keeps the app running without a window changed. */
  onWork(w: Work): void;
}

let agentHost: { stop: () => void } | null = null;

export async function startServices(server: Pick<WebServer, "origin" | "token">, window: Window): Promise<void> {
  // The Windows command sandbox (docs/product/code.md#the-sandbox-on-windows).
  useSandboxHelper(path.join(path.dirname(program("ngtr-sandbox")), "ngtr-sandbox.exe"));
  // ripgrep for the agent's grep tool (docs/product/code.md#search), fetched by scripts/fetch-ripgrep.mjs.
  useRipgrep(program("rg"));
  // The terminal service (desktop/native/terminal, docs/product/code.md#terminal), built by scripts/build-terminal.mjs.
  useTerminalService(program("ngtr-terminal"));
  // Screen control (docs/product/code.md#screen-control); its input helper (desktop/native/input) is built by
  // scripts/build-input.mjs.
  useScreenControl(program("ngtr-input"));
  installCodeHost();
  installFilePreview(project);
  installElsewhere();
  await startKeychain();
  await installAccount(() => window.showMain());
  await installPlan();
  // Before the agent host, which gets the local models' address with its first message.
  installKeepAwake();
  await installLocalModels(() => window.showMain());
  agentHost = await installAgentHost(
    server,
    (w) => {
      setWorking("code", w.running > 0);
      window.onWork(w);
    },
    (session) => window.showSession(session),
  );
}

/**
 * Stops what runs, also when not all of it has started; done once the sessions are saved. Terminals go on for the next
 * launch.
 */
export async function stopServices(): Promise<void> {
  const saved = agentHost?.stop();
  stopAllCommands();
  stopLocalModels();
  await saved;
}
