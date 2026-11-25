/**
 * Entry point of the agent host's background process (desktop/scripts/build-agent.mjs bundles it; the desktop main
 * process starts it with `utilityProcess.fork`). Not imported by the web app.
 */

import { startHostProcess, type Port } from "./host-process";

const port = (process as unknown as { parentPort?: Port }).parentPort;
if (!port) throw new Error("The agent host runs only as NeuralGTR Desktop's utility process.");
startHostProcess(port);
