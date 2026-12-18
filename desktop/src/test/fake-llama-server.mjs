#!/usr/bin/env node
// Stands in for llama-server where a test runs it by path (cli/local-models.test.ts): takes llama-server's own
// arguments, finds --port, and answers as fake-engine.mjs does.
const at = process.argv.indexOf("--port");
process.argv = [process.argv[0], process.argv[1], process.argv[at + 1]];
await import("./fake-engine.mjs");
