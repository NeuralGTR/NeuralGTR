"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { SkillEditor } from "@/components/code/skills-panel";
import { DownloadIcon, EditIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { BUILT_IN_SKILLS, type BuiltInSkill, type SkillInfo } from "@/lib/agent/commands";
import { deleteSkill, exportSkill, getSkill, importSkill, saveSkill, type SkillDraft } from "@/lib/agent/sessions";
import { onSkillsOff, setSkillOff, skillsOff } from "@/lib/agent/skill-settings";
import { draftSkill } from "@/lib/chat/api-client";
import { downloadFile } from "@/lib/chat/chat-export";
import { desktopCall, useDesktopBridge } from "@/lib/desktop/desktop-bridge";
import { browserSkills, deleteBrowserSkill, onBrowserSkills, parseSkillMarkdown, saveBrowserSkill, skillMarkdown } from "@/lib/tools/skill-store";
import { CHAT_SKILLS } from "@/lib/tools/skill-tools";
import type { ChatSettings } from "@/types/chat";

import { Row, Switch, secondaryBtn } from "./settings-controls";
import { SkillCatalogs } from "./skill-catalogs-settings";

const offKey = () => [...skillsOff()].sort().join("\n");
const browserKey = () => JSON.stringify(browserSkills());
const iconBtn = "flex size-9 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground";

/**
 * Settings → Skills (docs/product/web.md#skills): skills in chats on or off, your own skills (made, edited,
 * imported and exported here), and every built-in skill with an on/off switch. In NeuralGTR Desktop your skills
 * are the folders in ~/.neuralgtr/skills, shared with Code; in a browser they are kept in this browser.
 * Project skills are managed in Code (Inspector → Skills).
 */
export function SkillsSettings({ settings, set }: { settings: ChatSettings; set: <K extends keyof ChatSettings>(key: K, value: ChatSettings[K]) => void }) {
  const desktop = useDesktopBridge();
  const offText = useSyncExternalStore(onSkillsOff, offKey, () => "");
  const off = new Set(offText ? offText.split("\n") : []);
  const browserText = useSyncExternalStore(onBrowserSkills, browserKey, () => "[]");
  const [desktopOwn, setDesktopOwn] = useState<SkillInfo[]>([]);
  const [draft, setDraft] = useState<SkillDraft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // AI writes skills on the helper model when one is set (Settings → Models), else the chat model.
  const model = settings.helperModel || settings.model;

  const fetchOwn = useCallback(
    () =>
      desktop
        ? desktopCall<{ skills: SkillInfo[] }>("code:custom", {}).then((r) => r.skills.filter((s) => s.source === "user"), () => [] as SkillInfo[])
        : Promise.resolve([] as SkillInfo[]),
    [desktop],
  );
  const reload = useCallback(async () => setDesktopOwn(await fetchOwn()), [fetchOwn]);
  useEffect(() => {
    let live = true;
    void fetchOwn().then((list) => live && setDesktopOwn(list));
    return () => {
      live = false;
    };
  }, [fetchOwn]);

  const own: SkillInfo[] = desktop
    ? desktopOwn
    : (JSON.parse(browserText) as { name: string; description: string }[]).map((s) => ({ name: s.name, description: s.description, source: "user" as const }));
  const replaced = new Set(own.map((s) => s.name));

  const run = async (fn: () => Promise<string | null | void> | string | null | void) => {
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

  const edit = (s: SkillInfo) =>
    run(async () => {
      if (desktop) {
        const full = await getSkill(undefined, s.name);
        setDraft({ scope: "user", name: full.name, description: full.description, body: full.body, previous: full.name });
      } else {
        const b = browserSkills().find((x) => x.name === s.name);
        if (b) setDraft({ scope: "user", ...b, previous: b.name });
      }
    });
  const customize = (b: BuiltInSkill) => setDraft({ scope: "user", name: b.name, description: b.description, body: b.body });
  const save = (d: SkillDraft) =>
    run(async () => {
      const name = desktop ? (await saveSkill(undefined, { ...d, scope: "user" })).name : saveBrowserSkill(d);
      setDraft(null);
      return `Saved /${name}.`;
    });
  const remove = (s: SkillInfo) => {
    if (!window.confirm(`Delete the skill ${s.name}?`)) return;
    void run(async () => {
      if (desktop) await deleteSkill(undefined, s.name, "user");
      else deleteBrowserSkill(s.name);
      return `Deleted ${s.name}.`;
    });
  };
  const exportOne = (s: SkillInfo) =>
    run(async () => {
      if (desktop) return (await exportSkill(undefined, s.name)) ? `Exported ${s.name}.` : null;
      const b = browserSkills().find((x) => x.name === s.name);
      if (b) downloadFile(`${b.name}.SKILL.md`, skillMarkdown(b), "text/markdown");
    });
  const importFile = (file: File) =>
    run(async () => {
      if (file.size > 200_000) throw new Error("That file is too big for a skill (200 KB at most).");
      const s = parseSkillMarkdown(await file.text(), file.name.replace(/(\.skill)?\.md$/i, "").replace(/^SKILL$/i, "imported-skill"));
      if (browserSkills().some((x) => x.name === s.name)) throw new Error(`There is already a skill named ${s.name}.`);
      return `Imported ${saveBrowserSkill(s)}.`;
    });

  if (draft)
    return (
      <div className="flex flex-col py-4">
        <SkillEditor draft={draft} error={error} scopes={false} ai={model ? (ask, d) => draftSkill(model, ask, "chat", d) : undefined} onCancel={() => (setDraft(null), setError(null))} onSave={(d) => void save(d)} />
      </div>
    );

  const builtInRows = (list: BuiltInSkill[]) => (
    <ul className="divide-y divide-border">
      {list.map((b) => {
        const shadowed = replaced.has(b.name);
        return (
          <li key={b.name} className="flex items-center gap-2 py-3">
            <div className="min-w-0 flex-1">
              <p className="font-mono text-[13px]">/{b.name}</p>
              <p className="text-sm leading-5 text-muted">{shadowed ? "Replaced by your own skill of this name." : b.description}</p>
            </div>
            <button type="button" onClick={() => customize(b)} aria-label={`Customize ${b.name}`} title="Customize (saves your own copy that replaces it)" className={iconBtn}>
              <EditIcon size={15} />
            </button>
            {!shadowed && <Switch checked={!off.has(b.name)} onChange={(on) => setSkillOff(b.name, !on)} label={`${b.name} on`} />}
          </li>
        );
      })}
    </ul>
  );

  return (
    <>
      <Row
        title="Skills in chats"
        hint="Skills are instructions for a kind of task. The model sees their names and loads one when a request fits; type / in the message box to run one yourself. Works with any model that can call tools."
      >
        <Switch checked={settings.skills !== false} onChange={(v) => set("skills", v)} label="Skills in chats" />
      </Row>

      <Row
        title="Your skills"
        hint={
          desktop
            ? "Used in chats and in every Code project. They are folders with a SKILL.md in ~/.neuralgtr/skills, so other tools that read skills can use them too."
            : "Used in your chats, and kept in this browser. In NeuralGTR Desktop your skills are folders in ~/.neuralgtr/skills, shared with Code."
        }
        stack
      >
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setDraft({ scope: "user", name: "", description: "", body: "" })}
            className="flex items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-sm font-medium text-accent-foreground"
          >
            <PlusIcon size={15} /> New skill
          </button>
          {desktop ? (
            <>
              <button type="button" onClick={() => void run(async () => ((await importSkill(undefined, "user", "zip")) ? "Imported." : null))} className={secondaryBtn}>
                Import .zip
              </button>
              <button type="button" onClick={() => void run(async () => ((await importSkill(undefined, "user", "folder")) ? "Imported." : null))} className={secondaryBtn}>
                Import folder
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => fileInput.current?.click()} className={secondaryBtn}>
                Import SKILL.md
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".md,text/markdown"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void importFile(f);
                }}
              />
            </>
          )}
        </div>
        {(error || note) && (
          <p role="status" className={`text-sm ${error ? "text-danger" : "text-muted"}`}>
            {error ?? note}
          </p>
        )}
        {own.length ? (
          <ul className="divide-y divide-border">
            {own.map((s) => (
              <li key={s.name} className="flex items-center gap-1 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-mono text-[13px]">/{s.name}</p>
                  <p className="text-sm leading-5 text-muted">{s.description || "No description"}</p>
                </div>
                <button type="button" onClick={() => void edit(s)} aria-label={`Edit ${s.name}`} title="Edit" className={iconBtn}>
                  <EditIcon size={15} />
                </button>
                <button type="button" onClick={() => void exportOne(s)} aria-label={`Export ${s.name}`} title={desktop ? "Export as .zip" : "Download SKILL.md"} className={iconBtn}>
                  <DownloadIcon size={15} />
                </button>
                <button type="button" onClick={() => remove(s)} aria-label={`Delete ${s.name}`} title="Delete" className={`${iconBtn} hover:text-danger`}>
                  <TrashIcon size={15} />
                </button>
                <span className="ml-1">
                  <Switch checked={!off.has(s.name)} onChange={(on) => setSkillOff(s.name, !on)} label={`${s.name} on`} />
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">None yet.</p>
        )}
      </Row>

      {desktop && <SkillCatalogs onChange={() => void reload()} />}

      <Row title="Built in for chats" hint="Turn any off, or customize one: your copy replaces it." stack>
        {builtInRows(CHAT_SKILLS)}
      </Row>
      {desktop && (
        <Row title="Built in for Code" hint="Used in every Code project. A project's own skills are managed in Code, under Inspector → Skills." stack>
          {builtInRows(BUILT_IN_SKILLS)}
        </Row>
      )}
    </>
  );
}
