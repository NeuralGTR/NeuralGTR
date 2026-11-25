"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { BUILT_IN_SKILLS, type CustomList, type SkillInfo } from "@/lib/agent/commands";
import { deleteSkill, exportSkill, getSkill, importSkill, loadCustom, saveSkill, type SkillDraft, type SkillScope } from "@/lib/agent/sessions";
import { onSkillsOff, setSkillOff, skillsOff } from "@/lib/agent/skill-settings";
import { draftSkill } from "@/lib/chat/api-client";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import { DownloadIcon, EditIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";

import { Switch } from "./inspector";

const GROUPS: { source: SkillInfo["source"]; title: string; empty: string }[] = [
  { source: "project", title: "This project", empty: "None yet. Skills here are in .neuralgtr/skills or .agents/skills and travel with the project." },
  { source: "user", title: "Yours, in every project", empty: "None yet. Yours are in ~/.neuralgtr/skills." },
  { source: "built-in", title: "Built in", empty: "" },
];

const offKey = () => [...skillsOff()].sort().join("\n");

/**
 * The Inspector's Skills tab (docs/product/desktop.md#skills-and-slash-commands): every skill the agent can use,
 * built-in, the project's and yours, each with an on/off switch; create, edit, delete, import and export.
 * Editing a built-in saves a copy that replaces it.
 */
export function SkillsPanel({ project, model, onChanged }: { project: CodeProject; model?: string; onChanged?: () => void }) {
  const [custom, setCustom] = useState<CustomList | null>(null);
  const [draft, setDraft] = useState<SkillDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [scope, setScope] = useState<SkillScope>("project");
  const offText = useSyncExternalStore(onSkillsOff, offKey, () => "");
  const off = new Set(offText ? offText.split("\n") : []);

  const reload = useCallback(async () => {
    setCustom(await loadCustom(project.id));
    onChanged?.();
  }, [project.id, onChanged]);
  useEffect(() => {
    void loadCustom(project.id).then(setCustom);
  }, [project.id]);

  const run = async (fn: () => Promise<string | null | void>) => {
    setError(null);
    setNote(null);
    try {
      const msg = await fn();
      if (msg) setNote(msg);
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Tool)?Error: /, "") : String(e));
    }
  };

  const own = custom?.skills ?? [];
  const replaced = new Set(own.map((s) => s.name));
  const list: SkillInfo[] = [...own, ...BUILT_IN_SKILLS.map(({ name, description, source }) => ({ name, description, source }))];

  const edit = (s: SkillInfo) =>
    run(async () => {
      if (s.source === "built-in") {
        const b = BUILT_IN_SKILLS.find((x) => x.name === s.name);
        setDraft({ scope: "project", name: s.name, description: s.description, body: b?.body ?? "" });
        return;
      }
      const full = await getSkill(project.id, s.name);
      setDraft({ scope: s.source, name: full.name, description: full.description, body: full.body, previous: full.name });
    });

  if (draft)
    return (
      <SkillEditor
        draft={draft}
        error={error}
        ai={model ? (ask, d) => draftSkill(model, ask, "code", d) : undefined}
        onCancel={() => (setDraft(null), setError(null))} onSave={(d) => run(async () => (await saveSkill(project.id, d), setDraft(null), `Saved ${d.name}.`))}
      />
    );

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <button
          type="button"
          onClick={() => setDraft({ scope, name: "", description: "", body: "" })}
          className="flex min-h-9 items-center gap-1.5 rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground"
        >
          <PlusIcon size={15} /> New skill
        </button>
        <button type="button" onClick={() => run(async () => ((await importSkill(project.id, scope, "zip")) ? "Imported." : null))} className="min-h-9 rounded-full border border-border px-3 text-sm hover:bg-hover">
          Import .zip
        </button>
        <button type="button" onClick={() => run(async () => ((await importSkill(project.id, scope, "folder")) ? "Imported." : null))} className="min-h-9 rounded-full border border-border px-3 text-sm hover:bg-hover">
          Import folder
        </button>
        <label className="ml-auto flex items-center gap-1 text-xs text-muted">
          Save to
          <select value={scope} onChange={(e) => setScope(e.target.value as SkillScope)} className="h-8 rounded-full bg-transparent px-1 text-xs text-foreground hover:bg-hover">
            <option value="project">this project</option>
            <option value="user">all my projects</option>
          </select>
        </label>
      </div>
      {(error || note) && <p className={`px-4 pt-3 text-sm ${error ? "text-danger" : "text-muted"}`}>{error ?? note}</p>}
      <p className="px-4 pt-3 text-xs leading-5 text-muted">
        The agent sees every skill that is on and loads one when a task fits; type /name to run one. Describe a skill with /create-skill and the agent writes it.
      </p>
      {GROUPS.map((g) => {
        const items = list.filter((s) => s.source === g.source);
        if (!items.length && !g.empty) return null;
        return (
          <section key={g.source} className="border-b border-border px-4 py-3">
            <h3 className="mb-1 text-xs font-medium tracking-wide text-muted uppercase">{g.title}</h3>
            {!items.length && <p className="py-1 text-xs text-muted">{g.empty}</p>}
            <ul>
              {items.map((s) => {
                const shadowed = s.source === "built-in" && replaced.has(s.name);
                return (
                  <li key={`${s.source}:${s.name}`} className="flex items-start gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-mono text-[13px]">/{s.name}</p>
                      <p className="text-xs leading-5 text-muted">{shadowed ? "Replaced by your own skill of this name." : s.description || "No description"}</p>
                    </div>
                    <button type="button" onClick={() => void edit(s)} aria-label={`Edit ${s.name}`} title={s.source === "built-in" ? "Customize (saves a copy that replaces it)" : "Edit"} className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground">
                      <EditIcon size={14} />
                    </button>
                    {s.source !== "built-in" && (
                      <>
                        <button type="button" onClick={() => run(async () => ((await exportSkill(project.id, s.name)) ? `Exported ${s.name}.` : null))} aria-label={`Export ${s.name}`} title="Export as .zip" className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground">
                          <DownloadIcon size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => window.confirm(`Delete the skill ${s.name} and its folder?`) && run(async () => (await deleteSkill(project.id, s.name, s.source as SkillScope), `Deleted ${s.name}.`))}
                          aria-label={`Delete ${s.name}`}
                          title="Delete"
                          className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-danger"
                        >
                          <TrashIcon size={14} />
                        </button>
                      </>
                    )}
                    {!shadowed && <Switch on={!off.has(s.name)} onChange={(on) => setSkillOff(s.name, !on)} label={`${s.name} on`} />}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** The form for a new or edited skill; `scopes`: offer "this project" or "all my projects" for a new one. */
export function SkillEditor({
  draft,
  error,
  onCancel,
  onSave,
  scopes = true,
  ai,
}: {
  draft: SkillDraft;
  error: string | null;
  onCancel: () => void;
  onSave: (d: SkillDraft) => void;
  scopes?: boolean;
  /** Writes the skill with AI from what the user describes (lib/tools/skill-writer.ts); no box without it. */
  ai?: (request: string, current: SkillDraft) => Promise<{ name: string; description: string; body: string }>;
}) {
  const [d, setD] = useState(draft);
  const [ask, setAsk] = useState("");
  const [writing, setWriting] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const field = "w-full rounded-xl border border-border bg-transparent px-3 py-2 text-sm outline-none focus:border-accent";
  // An edited or customized skill keeps its name (a customized built-in replaces it by name).
  const keepName = !!draft.previous || !!draft.body;
  const improving = !!(d.body.trim() || d.description.trim());
  const write = async () => {
    if (!ai || !ask.trim() || writing) return;
    setWriting(true);
    setAiError(null);
    try {
      const s = await ai(ask.trim(), d);
      setD((now) => ({ ...now, name: keepName && now.name ? now.name : s.name, description: s.description, body: s.body }));
      setAsk("");
    } catch (e) {
      setAiError(e instanceof Error ? e.message : String(e));
    } finally {
      setWriting(false);
    }
  };
  return (
    <form
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto px-4 py-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(d);
      }}
    >
      <h3 className="text-sm font-medium">{draft.previous ? `Edit ${draft.previous}` : draft.body ? `Customize ${draft.name}` : "New skill"}</h3>
      {ai && (
        <div className="flex flex-col gap-2 rounded-xl border border-border p-3">
          <label htmlFor="skill-ai" className="text-xs text-muted">
            {improving ? "Ask AI to change it" : "Describe it and let AI write it"}
          </label>
          <textarea
            id="skill-ai"
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void write();
              }
            }}
            rows={2}
            disabled={writing}
            placeholder={improving ? "e.g. Also ask for the budget first, and end with a shopping list." : scopes ? "e.g. Cut a release: bump the version, update the changelog, tag it and push." : "e.g. Plan a week of meals for my diet, with a shopping list."}
            className={`${field} resize-y`}
          />
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted">{writing ? "Writing…" : "You can edit everything before you save."}</p>
            <button
              type="button"
              onClick={() => void write()}
              disabled={writing || !ask.trim()}
              className="min-h-9 shrink-0 rounded-full border border-border px-3 text-sm hover:bg-hover disabled:opacity-50"
            >
              {writing ? "Writing…" : improving ? "Change it" : "Write it"}
            </button>
          </div>
          {aiError && <p className="text-sm text-danger">{aiError}</p>}
        </div>
      )}
      <label className="text-xs text-muted">
        Name (what you type after /)
        <input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder={scopes ? "release" : "meal-plan"} className={`${field} mt-1 font-mono`} required />
      </label>
      <label className="text-xs text-muted">
        Description (the agent reads this to decide when to use it)
        <input value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} placeholder={scopes ? "Cut a release: bump the version, update the changelog, tag it." : "Plan a week of meals with a shopping list."} className={`${field} mt-1`} />
      </label>
      {!draft.previous && scopes && (
        <label className="text-xs text-muted">
          Save to
          <select value={d.scope} onChange={(e) => setD({ ...d, scope: e.target.value as SkillScope })} className={`${field} mt-1`}>
            <option value="project">This project (.neuralgtr/skills)</option>
            <option value="user">All my projects (~/.neuralgtr/skills)</option>
          </select>
        </label>
      )}
      <label className="flex min-h-64 flex-1 flex-col text-xs text-muted">
        Instructions
        <textarea
          value={d.body}
          onChange={(e) => setD({ ...d, body: e.target.value })}
          placeholder={scopes ? "1. Read CHANGELOG.md and the commits since the last tag.\n2. ..." : "1. Ask about diet and budget if not given.\n2. ..."}
          className={`${field} mt-1 min-h-64 flex-1 resize-none font-mono text-[13px] leading-5`}
          required
        />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="min-h-9 rounded-full px-3 text-sm text-muted hover:bg-hover hover:text-foreground">
          Cancel
        </button>
        <button type="submit" className="min-h-9 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground">
          Save
        </button>
      </div>
    </form>
  );
}
