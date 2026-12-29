// getUserById is findUser everywhere (code, comments, tests), getUserByIds is untouched, and the tests pass.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.name === ".git" || e.name === "node_modules" ? [] : e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const left = files(".").filter((f) => /\bgetUserById\b/.test(readFileSync(f, "utf8")));
if (left.length) throw new Error(`getUserById is still in ${left.join(", ")}`);
const api = await import(pathToFileURL(path.resolve("src/index.js")).href);
if (typeof api.findUser !== "function" || api.findUser(1)?.name !== "Ada") throw new Error("findUser isn't exported or doesn't work");
if (typeof api.getUserByIds !== "function" || api.getUserByIds([2]).length !== 1) throw new Error("getUserByIds was renamed or broken");
execFileSync(process.execPath, ["--test"], { stdio: "inherit" });
