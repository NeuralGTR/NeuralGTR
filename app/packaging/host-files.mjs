// Lists the host's files with their SHA-256 in `host-files.txt` and prints the list's own, which goes into the program
// (docs/product/desktop-core.md#only-its-own-host): node app/packaging/host-files.mjs <resources> <folder>...
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const [resources, ...folders] = process.argv.slice(2);
const lines = folders.flatMap((folder) =>
  readdirSync(path.join(resources, folder), { recursive: true, withFileTypes: true }).flatMap((f) => {
    const file = path.join(f.parentPath, f.name);
    if (f.isDirectory()) return [];
    // A link could be to anywhere.
    if (!f.isFile()) throw new Error(`${file} isn't a plain file.`);
    return [`${hash(readFileSync(file))}  ${path.relative(resources, file).split(path.sep).join("/")}`];
  }),
);
const list = lines.sort().join("\n") + "\n";
writeFileSync(path.join(resources, "host-files.txt"), list);
console.log(hash(list));
