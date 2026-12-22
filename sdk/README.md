# NeuralGTR SDK

A small typed client for `ngtr serve`: NeuralGTR Code, on your computer or a server, from your own program. It has no dependencies and runs in Node.js 22 or newer and in browsers.

**Status:** experimental, and not on npm yet. Build it from this folder:

```bash
npm ci --prefix ../web --ignore-scripts && npm ci && npm run build
```

Start the server in a project's folder and read its key:

```bash
ngtr serve
```

```bash
ngtr serve key
```

```ts
import { connect } from "@neuralgtr/sdk";

const ngtr = await connect({ address: "http://127.0.0.1:4790", key: process.env.NGTR_SERVE_KEY! });
const [project] = await ngtr.projects();
const [model] = await ngtr.models();

const session = await ngtr.start({ project, model });
const turn = await session.send("Fix the failing test", {
  onQuestion: (q) => (q.name === "run_command" && q.args.command === "npm test" ? "once" : "deny"),
});
console.log(turn.text);
ngtr.close();
```

The key gives full access to the folders the server works in. Keep it in an environment variable, never in code or in a page others can open.

Everything it can do, and the protocol under it: [the agent host](../docs/product/agent-host.md#sdk).
