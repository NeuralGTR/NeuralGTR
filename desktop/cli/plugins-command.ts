/**
 * `ngtr plugins` (docs/product/code.md#plugins): the plugins of this folder and whether each is on, installing one from
 * npm or a git repository, updating and removing it, and turning one off. Installing asks here, in the terminal, with
 * what the plugin adds and where it is from; without a terminal to ask in, nothing is installed.
 */

import { pluginApprovals } from "../src/code/local-calls.js";
import { installPlugin, newestPlugin, removePlugin, sourceLine, updatePlugin, type Ask } from "../src/code/plugin-install.js";
import { loadPlugins, type Plugin } from "../src/code/plugins.js";
import { translator } from "../src/i18n.js";
import { ngtrLocale } from "./language.js";

const say = translator("ngtr.plugins", ngtrLocale);

/** Runs it and gives the exit code; `confirm` is a yes/no in the terminal, always no when nobody is there. */
export async function pluginsCommand(stateDir: string, root: string, args: readonly string[], confirm: (question: string) => Promise<boolean>, home?: string): Promise<number> {
  const approvals = pluginApprovals(stateDir, root, home);
  const [sub, ...rest] = args;
  const name = rest.join(" ");
  const out = (text: string) => void process.stdout.write(`${text}\n`);
  const fail = (text: string) => {
    process.stderr.write(`${text}\n`);
    return 1;
  };
  const ask: Ask = (q) => confirm(`${say("question", { action: q.action, name: q.name, version: q.version, before: q.before, summary: q.summary, source: q.source })} `);
  const mine = async (): Promise<Plugin | undefined> => (await loadPlugins(null, home)).find((p) => p.source && [p.id, p.manifest?.name, p.id.replace(/^user:/, "")].includes(name));
  try {
    switch (sub) {
      case undefined: {
        const list = await approvals.list(null);
        if (!list.length) out(say("none"));
        for (const p of list) {
          out(say("line", { on: String(p.approved), name: p.name, version: p.version ?? "", scope: p.scope }));
          for (const l of [p.description, p.points.length && say("hooks", { points: p.points.join(", ") }), p.commands.length && say("commands", { names: p.commands.map((c) => `/${c}`).join(", ") }), p.source && sourceLine(p.source), p.error])
            if (l) out(`     ${l}`);
        }
        if (list.some((p) => !p.approved)) out(`\n${say("offIsAsked")}`);
        return 0;
      }
      case "add": {
        if (!name) return fail(say("addNeeds"));
        const r = await installPlugin(name, ask, home);
        if (!r) return fail(say("notInstalled"));
        approvals.trust(`user/${r.id}`, r.hash);
        out(say("installed"));
        return 0;
      }
      case "update": {
        const p = name ? await mine() : undefined;
        if (name && !p) return fail(say("noInstalled", { name }));
        let failed = false;
        for (const x of p ? [p] : (await loadPlugins(null, home)).filter((y) => y.source)) {
          const title = x.manifest?.name ?? x.id;
          try {
            if (!(await newestPlugin(x.id, home))) {
              out(say("newest", { name: title }));
              continue;
            }
            const r = await updatePlugin(x.id, ask, home);
            if (r) approvals.trust(`user/${r.id}`, r.hash);
            out(r ? say("updated", { name: title }) : say("notUpdated", { name: title }));
          } catch (e) {
            // One that can't be reached doesn't keep the others from their update.
            failed = true;
            fail(`${title}: ${e instanceof Error ? e.message : String(e)}`);
          }
        }
        return failed ? 1 : 0;
      }
      case "remove": {
        const p = await mine();
        if (!p) return fail(say("noInstalled", { name }));
        const yes = async (x: Plugin) => {
          const said = await confirm(`${say("removeQuestion", { name: x.manifest?.name ?? x.id, dir: x.dir })} `);
          if (said) await approvals.forget(x.id);
          return said;
        };
        if (!(await removePlugin(p.id, yes, home))) return fail(say("notRemoved"));
        out(say("removed"));
        return 0;
      }
      case "off":
        if (!name) return fail(say("offNeeds"));
        if (!(await approvals.forget(name))) return fail(say("noPlugin", { name }));
        out(say("off", { name }));
        return 0;
      default:
        return fail(say("unknown", { sub }));
    }
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}
