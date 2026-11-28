// Calls the web app's own prompt builders, so SFT rows use exactly the prompts the app sends
// (neuralgtr/synthetic/app_prompts.py). Input on stdin: {"calls": [[module, function, args], ...]};
// output: a JSON array of results. {"$date": "ISO"} in args becomes a Date.
// Run: node --no-warnings --import ./register.mjs bridge.mjs
const MODULES = {
  context: "@/lib/chat/context",
  checkpoint: "@/lib/chat/checkpoint",
  memory: "@/lib/chat/memory",
  title: "@/lib/chat/chat-title",
  search: "@/lib/search/prompt",
  decide: "@/lib/search/decide",
  canvas: "@/lib/chat/canvas",
  visuals: "@/lib/visuals/visuals",
  quiz: "@/lib/visuals/quiz",
  // NeuralGTR Code (neuralgtr/synthetic/codeagent.py): system prompt, tool schemas, the file nudge
  agentPrompt: "@/lib/agent/prompt",
  agentTools: "@/lib/agent/tools",
  agentLoop: "@/lib/agent/loop",
  agentTeam: "@/lib/agent/team",
  // The chat's tools (neuralgtr/synthetic/apptools.py): web, memory and computer-access specs and prompt lines
  chatTools: "@/lib/tools/chat-tools",
};

const revive = (v) => {
  if (Array.isArray(v)) return v.map(revive);
  if (v && typeof v === "object") {
    if (typeof v.$date === "string") return new Date(v.$date);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)]));
  }
  return v;
};

const plain = (v) => (v instanceof Map ? Object.fromEntries(v) : v instanceof Set ? [...v] : v);

let input = "";
for await (const chunk of process.stdin) input += chunk;
const { calls } = JSON.parse(input);
const loaded = {};
const out = [];
for (const [mod, name, args] of calls) {
  if (!(mod in MODULES)) throw new Error(`unknown module ${mod}`);
  loaded[mod] ??= await import(MODULES[mod]);
  const f = loaded[mod][name];
  if (f === undefined) throw new Error(`${mod}.${name} is not exported`);
  out.push(plain(typeof f === "function" ? f(...revive(args ?? [])) : f));
}
process.stdout.write(JSON.stringify(out));
