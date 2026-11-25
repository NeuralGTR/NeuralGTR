// Module resolution for bridge.mjs: lets Node load the web app's TypeScript as the bundler does.
// `@/x` -> web/src/x(.ts|.tsx|/index.ts), extensionless relative imports, and "server-only" as empty.
import { statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web/src");

const isFile = (p) => {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
};

export async function resolve(spec, ctx, next) {
  if (spec === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
  let base = null;
  if (spec.startsWith("@/")) base = path.join(SRC, spec.slice(2));
  else if ((spec.startsWith("./") || spec.startsWith("../")) && ctx.parentURL?.startsWith("file:"))
    base = path.resolve(path.dirname(fileURLToPath(ctx.parentURL)), spec);
  if (base) {
    for (const p of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
      if (isFile(p)) return { url: pathToFileURL(p).href, shortCircuit: true };
    }
  }
  return next(spec, ctx);
}
