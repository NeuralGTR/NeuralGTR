/** What the native app says when it starts the host (docs/product/desktop-core.md#the-app-host). Nothing secret: other programs can read a program's arguments. */

import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

export interface Options {
  /** Where the app keeps its data. */
  data: string;
  logs: string;
  downloads: string;
  /** The packaged app's resources (the web app, the agent host, the bundled programs); null when run from this repository. */
  resources: string | null;
  version: string;
  /** The Electron app's data folder, to offer a copy of it (handover.ts); null without one. */
  electronData: string | null;
  /** The Apple team whose Node this is; the processes the host starts have to be the same (electron.ts). */
  nodeTeam: string | null;
  /**
   * Our server's `/updates/desktop`: this copy tells it once a day that it was used (install-count.ts) and asks it for newer
   * recommended local models (local-catalog.ts). Null for one that does neither.
   */
  countFeed: string | null;
  /** The system's languages, the preferred one first ("de-DE"). */
  languages: string[];
}

export function readOptions(args: string[]): Options {
  const text = { type: "string" } as const;
  const { values } = parseArgs({ args, options: { data: text, logs: text, downloads: text, resources: text, version: text, languages: text, "electron-data": text, "count-feed": text, "node-team": text } });
  for (const [name, v] of Object.entries(values)) {
    if (["data", "logs", "downloads", "resources", "electron-data"].includes(name) && !path.isAbsolute(v)) throw new Error(`--${name} must be a full path.`);
  }
  if (!values.data) throw new Error("--data must say where the app keeps its data.");
  if (!values.version || !/^\d+\.\d+\.\d+/.test(values.version)) throw new Error("--version must be the app's version.");
  const team = values["node-team"] ?? null;
  if (team !== null && !/^[A-Z0-9]{10}$/.test(team)) throw new Error("--node-team must be an Apple team's id.");
  return {
    data: path.resolve(values.data),
    logs: path.resolve(values.logs ?? path.join(values.data, "logs")),
    downloads: path.resolve(values.downloads ?? path.join(os.homedir(), "Downloads")),
    resources: values.resources ? path.resolve(values.resources) : null,
    version: values.version,
    electronData: values["electron-data"] ? path.resolve(values["electron-data"]) : null,
    nodeTeam: team,
    countFeed: values["count-feed"] ?? null,
    languages: (values.languages ?? "").split(",").filter(Boolean),
  };
}
