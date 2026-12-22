"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { BUILT_IN_SKILLS, type CustomList, type SkillInfo } from "@/lib/agent/commands";
import { deleteSkill, exportSkill, getSkill, importSkill, loadCustom, saveSkill, type SkillDraft, type SkillScope } from "@/lib/agent/sessions";
import { onSkillsOff, setSkillOff, skillsOff } from "@/lib/agent/skill-settings";
import { draftSkill } from "@/lib/chat/api-client";
import type { CodeProject } from "@/lib/desktop/desktop-bridge";
import { DownloadIcon, EditIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";

import { Switch } from "./inspector";

const GROUPS: SkillInfo["source"][] = ["project", "user", "mcp", "built-in"];

const offKey = () => [...skillsOff()].sort().join("\n");

/**
 * The Inspector's Skills tab (docs/product/code.md#skills-and-slash-commands): every skill the agent can use,
 * built-in, the project's and yours, each with an on/off switch; create, edit, delete, import and export.
 * Editing a built-in saves a copy that replaces it.
 */
export function SkillsPanel({ project, model, onChanged }: { project: CodeProject; model?: string; onChanged?: () => void }) {
  const t = useTranslations("code.skillsPanel");
  const groups: Record<SkillInfo["source"], { title: string; empty: string }> = {
    project: { title: t("groups.project"), empty: t("groups.projectEmpty") },
    user: { title: t("groups.user"), empty: t("groups.userEmpty") },
    mcp: { title: t("groups.mcp"), empty: t("groups.mcpEmpty") },
    "built-in": { title: t("groups.builtIn"), empty: "" },
  };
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
      if (s.source === "mcp") return;
      const full = await getSkill(project.id, s.name);
      setDraft({ scope: s.source, name: full.name, description: full.description, body: full.body, previous: full.name });
    });

  if (draft)
    return (
      <SkillEditor
        draft={draft}
        error={error}
        ai={model ? (ask, d) => draftSkill(model, ask, "code", d) : undefined}
        onCancel={() => (setDraft(null), setError(null))} onSave={(d) => run(async () => (await saveSkill(project.id, d), setDraft(null), t("saved", { name: d.name })))}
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
          <PlusIcon size={15} /> {t("newSkill")}
        </button>
        <button type="button" onClick={() => run(async () => ((await importSkill(project.id, scope, "zip")) ? t("imported") : null))} className="min-h-9 rounded-full border border-border px-3 text-sm hover:bg-hover">
          {t("importZip")}
        </button>
        <button type="button" onClick={() => run(async () => ((await importSkill(project.id, scope, "folder")) ? t("imported") : null))} className="min-h-9 rounded-full border border-border px-3 text-sm hover:bg-hover">
          {t("importFolder")}
        </button>
        <label className="ml-auto flex items-center gap-1 text-xs text-muted">
          {t("saveTo")}
          <select value={scope} onChange={(e) => setScope(e.target.value as SkillScope)} className="h-8 rounded-full bg-transparent px-1 text-xs text-foreground hover:bg-hover">
            <option value="project">{t("thisProject2")}</option>
            <option value="user">{t("allMyProjects")}</option>
          </select>
        </label>
      </div>
      {(error || note) && <p className={`px-4 pt-3 text-sm ${error ? "text-danger" : "text-muted"}`}>{error ?? note}</p>}
      <p className="px-4 pt-3 text-xs leading-5 text-muted">
        {t("theAgentSeesEvery")}
      </p>
      {GROUPS.map((source) => {
        const g = { source, ...groups[source] };
        const items = list.filter((s) => s.source === g.source);
        if (!items.length && !g.empty) return null;
        return (
          <section key={g.source} className="border-b border-border px-4 py-3">
            <h3 className="mb-1 text-xs font-medium tracking-wide text-muted uppercase">{g.title}</h3>
            {source === "mcp" && items.length > 0 && <p className="py-1 text-xs leading-5 text-muted">{t("mcpNote")}</p>}
            {!items.length && <p className="py-1 text-xs text-muted">{g.empty}</p>}
            <ul>
              {items.map((s) => {
                const shadowed = s.source === "built-in" && replaced.has(s.name);
                return (
                  <li key={`${s.source}:${s.name}`} className="flex items-start gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 font-mono text-[13px]">
                        <span className="min-w-0 break-all">/{s.name}</span>
                        {s.source === "mcp" && <span className="rounded-full border border-border px-2 font-sans text-[11px] text-muted">{t("fromServer", { server: s.name.split(":")[0] })}</span>}
                      </p>
                      <p className="text-xs leading-5 text-muted">{shadowed ? t("replacedByYourOwn") : s.description || t("noDescription")}</p>
                    </div>
                    {s.source !== "mcp" && <button type="button" onClick={() => void edit(s)} aria-label={t("edit", { name: s.name })} title={s.source === "built-in" ? t("customizeSavesACopy") : t("edit2")} className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground">
                      <EditIcon size={14} />
                    </button>}
                    {s.source !== "built-in" && s.source !== "mcp" && (
                      <>
                        <button type="button" onClick={() => run(async () => ((await exportSkill(project.id, s.name)) ? t("exported", { name: s.name }) : null))} aria-label={t("export", { name: s.name })} title={t("exportAsZip")} className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground">
                          <DownloadIcon size={14} />
                        </button>
                        <button
                          type="button"
                          onClick={() => window.confirm(t("confirmDelete", { name: s.name })) && run(async () => (await deleteSkill(project.id, s.name, s.source as SkillScope), t("deleted", { name: s.name })))}
                          aria-label={t("delete", { name: s.name })}
                          title={t("delete2")}
                          className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-danger"
                        >
                          <TrashIcon size={14} />
                        </button>
                      </>
                    )}
                    {!shadowed && <Switch on={!off.has(s.name)} onChange={(on) => setSkillOff(s.name, !on)} label={t("on", { name: s.name })} />}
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
  const t = useTranslations("code.skillsPanel");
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
      <h3 className="text-sm font-medium">{draft.previous ? t("edit3", { previous: draft.previous }) : draft.body ? t("customize", { name: draft.name }) : t("newSkill")}</h3>
      {ai && (
        <div className="flex flex-col gap-2 rounded-xl border border-border p-3">
          <label htmlFor="skill-ai" className="text-xs text-muted">
            {improving ? t("askAiToChange") : t("describeItAndLet")}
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
            placeholder={improving ? t("eGAlsoAsk") : scopes ? t("eGCutA") : t("eGPlanA")}
            className={`${field} resize-y`}
          />
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted">{writing ? t("writing") : t("youCanEditEverything")}</p>
            <button
              type="button"
              onClick={() => void write()}
              disabled={writing || !ask.trim()}
              className="min-h-9 shrink-0 rounded-full border border-border px-3 text-sm hover:bg-hover disabled:opacity-50"
            >
              {writing ? t("writing") : improving ? t("changeIt") : t("writeIt")}
            </button>
          </div>
          {aiError && <p className="text-sm text-danger">{aiError}</p>}
        </div>
      )}
      <label className="text-xs text-muted">
        {t("nameWhatYouType")}
        <input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} placeholder={scopes ? t("release") : t("mealPlan")} className={`${field} mt-1 font-mono`} required />
      </label>
      <label className="text-xs text-muted">
        {t("descriptionTheAgentReads")}
        <input value={d.description} onChange={(e) => setD({ ...d, description: e.target.value })} placeholder={scopes ? t("cutAReleaseBump") : t("planAWeekOf")} className={`${field} mt-1`} />
      </label>
      {!draft.previous && scopes && (
        <label className="text-xs text-muted">
          {t("saveTo")}
          <select value={d.scope} onChange={(e) => setD({ ...d, scope: e.target.value as SkillScope })} className={`${field} mt-1`}>
            <option value="project">{t("thisProjectNeuralgtrSkills")}</option>
            <option value="user">{t("allMyProjectsNeuralgtr")}</option>
          </select>
        </label>
      )}
      <label className="flex min-h-64 flex-1 flex-col text-xs text-muted">
        {t("instructions")}
        <textarea
          value={d.body}
          onChange={(e) => setD({ ...d, body: e.target.value })}
          placeholder={scopes ? t("n1ReadChangelogMd") : t("n1AskAboutDiet")}
          className={`${field} mt-1 min-h-64 flex-1 resize-none font-mono text-[13px] leading-5`}
          required
        />
      </label>
      {error && <p className="text-sm text-danger">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="min-h-9 rounded-full px-3 text-sm text-muted hover:bg-hover hover:text-foreground">
          {t("cancel")}
        </button>
        <button type="submit" className="min-h-9 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground">
          {t("save")}
        </button>
      </div>
    </form>
  );
}
