// Whether the browser engine's own tests passed on this very commit, on every system whose package has it: `node app/packaging/engine-passed.mjs`,
// in a release's first job (docs/product/desktop-core.md#in-a-release). It reads GitHub's list of runs with GITHUB_TOKEN, which needs `actions: read`.
// A job that was skipped, still runs, can't be read or isn't there didn't pass.
const WHERE = {
  "browser-engine.yml": ["Browser engine (ubuntu-latest)", "Browser engine (ubuntu-24.04-arm)", "Browser engine (windows-latest)", "Browser engine (windows-11-arm)", "Browser engine (macos-26-intel)"],
  // Skipped there when a commit changed nothing of the engine's. A run by hand has every job.
  "ci.yml": ["Browser engine (macOS)"],
};
/** Not a pull request's: it tries the commit merged with another. */
const EVENTS = ["push", "schedule", "workflow_dispatch"];

const { GITHUB_API_URL: api = "https://api.github.com", GITHUB_REPOSITORY: repository, GITHUB_SHA: commit, GITHUB_TOKEN: token } = process.env;

async function read(what) {
  const reply = await fetch(`${api}/repos/${repository}/actions/${what}`, {
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(30_000),
  });
  if (!reply.ok) throw new Error(`GitHub answered ${reply.status} when asked for ${what}.`);
  return reply.json();
}

/** What became of these jobs in the newest run that has them, by name. */
async function results(workflow, names) {
  const { workflow_runs: runs } = await read(`workflows/${workflow}/runs?head_sha=${commit}&per_page=100`);
  const ours = runs.filter((r) => r.head_sha === commit && EVENTS.includes(r.event)).sort((a, b) => b.run_number - a.run_number);
  const found = new Map();
  for (const run of ours) {
    if (names.every((n) => found.has(n))) break;
    const { jobs } = await read(`runs/${run.id}/jobs?per_page=100`);
    for (const j of jobs) if (names.includes(j.name) && !found.has(j.name) && j.conclusion !== "skipped") found.set(j.name, j.conclusion ?? "not finished");
  }
  return names.map((n) => [n, found.get(n) ?? "not run"]);
}

try {
  if (!repository || !/^[0-9a-f]{40}$/.test(commit ?? "") || !token) throw new Error("GITHUB_REPOSITORY, GITHUB_SHA and GITHUB_TOKEN must be set.");
  const wrong = [];
  for (const [workflow, names] of Object.entries(WHERE)) for (const [name, was] of await results(workflow, names)) if (was !== "success") wrong.push(`${name}: ${was}. Run ${workflow} by hand on this commit.`);
  if (wrong.length) throw new Error(`The browser engine's tests didn't pass on ${commit}:\n${wrong.map((w) => `  ${w}`).join("\n")}`);
  console.log(`The browser engine's tests passed on ${commit}, on every system.`);
} catch (e) {
  console.error(process.env.GITHUB_ACTIONS ? `::error::${e.message.replaceAll("\n", "%0A")}` : e.message);
  process.exitCode = 1;
}
