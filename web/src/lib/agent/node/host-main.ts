/**
 * Entry point of the agent host's background process (desktop/scripts/build-agent.mjs bundles it; the desktop main
 * process starts it with `utilityProcess.fork`). Not imported by the web app.
 */

import { NetworkError, applyNetwork, parseNetworkSettings } from "../../network/corporate";
import { startHostProcess, type Port } from "./host-process";

const port = (process as unknown as { parentPort?: Port }).parentPort;
if (!port) throw new Error("The agent host runs only as NeuralGTR Desktop's utility process.");
// The desktop app's network settings come as NEURALGTR_* variables (docs/operations/corporate-networks.md); it has
// already checked them, so a failure here is only logged.
try {
  applyNetwork(parseNetworkSettings(null, process.env));
} catch (e) {
  console.error(e instanceof NetworkError ? e.message : e);
}
startHostProcess(port);
