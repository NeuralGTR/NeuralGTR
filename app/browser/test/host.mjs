// The app's browser code for host.test.mjs and python.test.mjs, bundled as the app's host is (desktop/scripts/native-host.mjs).
import path from "node:path";
import { pathToFileURL } from "node:url";

const desktop = path.resolve(import.meta.dirname, "../../../desktop");
const load = (file) => import(pathToFileURL(path.join(desktop, file)).href);
const { build } = await load("node_modules/esbuild/lib/main.js");
const { common, nativeHost } = await load("scripts/native-host.mjs");

export async function bundle(outfile) {
  await build({
    ...common,
    ...nativeHost,
    entryPoints: undefined,
    stdin: {
      contents: `export { browserTool, browserView, closeBrowser, limitBrowser, scriptPage, setBrowserEmitter } from "./src/code/browser";
        export { BrowserWindow, configure } from "./src/app-host/electron";
        export { openEngine } from "./src/app-host/engine-pages";
        export { pythonPage } from "./src/app-host/python";
        export { setWebOrders } from "./src/app-host/web-view";`,
      resolveDir: desktop,
      loader: "ts",
    },
    outfile,
    format: "esm",
    banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  });
}
