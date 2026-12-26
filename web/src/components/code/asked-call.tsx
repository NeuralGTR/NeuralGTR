"use client";

import { useTranslations } from "next-intl";

import { alsoDoes, proposedChanges, wouldRun, type ToolItem } from "@/lib/agent/question";
import { COMMAND_TOOLS, describeCall } from "@/lib/agent/tools";
import { visible } from "@/lib/agent/visible";

import { EditDiff } from "./diff-view";
import { ScrollBox, WholeText } from "./whole-text";

/** What is asked about a call, by its tool; null for one that has no words of its own. */
export function useQuestion(): (name: string) => string | null {
  const t = useTranslations("code.toolCard.ask");
  return (name) => {
    if (COMMAND_TOOLS.has(name) || name === "run_terminal") return t("command");
    if (name === "browser_eval") return t("script");
    if (name === "write_file") return t("writeFile");
    if (name === "delete_file") return t("deleteFile");
    if (name === "move_file") return t("moveFile");
    if (name === "git_commit") return t("commit");
    if (name === "git_branch") return t("branch");
    if (name === "generate_image") return t("image");
    if (name === "generate_video") return t("video");
    if (name === "task") return t("task");
    if (name === "edit_file" || name === "multi_edit" || name === "apply_patch") return t("edit");
    return null;
  };
}

/**
 * All of what a call that waits for a yes would do, for the desktop's card and the phone's page: a command, a patch, or an
 * edit's file and its whole diff, with what can't be seen written out. `box`: how high something long may be before it scrolls.
 */
export function AskedCall({ item, box }: { item: ToolItem; box: string }) {
  const t = useTranslations("code.toolCard");
  const { name, args } = item;
  const runs = wouldRun(item);
  if (runs !== null)
    return (
      <>
        {name === "browser_type" && <p className="px-3 py-2 font-mono text-[12px] leading-5 break-words whitespace-pre-wrap">{visible(describeCall(name, args))}</p>}
        <ScrollBox className={box}>
          <WholeText text={runs} />
        </ScrollBox>
      </>
    );
  const changes = proposedChanges(item);
  const also = alsoDoes(item);
  const note =
    also &&
    {
      emptyFile: () => t("also.emptyFile"),
      wholeFile: () => t("also.wholeFile"),
      commitAll: () => t("also.commitAll"),
      commitPaths: () => t("also.commitPaths", { paths: also.paths }),
      newBranch: () => t("also.newBranch"),
    }[also.say]();
  const edits = ["edit_file", "write_file", "multi_edit", "apply_patch"].includes(name);
  // The rest of a call that can't be shown as a change, as it is; a commit's message when it has more than the line above.
  const message = name === "git_commit" ? String(args.message ?? "") : "";
  const text = name === "task" ? String(args.prompt ?? "") : message.includes("\n") ? message : !edits || changes ? null : name === "apply_patch" && typeof args.patch === "string" ? args.patch : JSON.stringify(args, null, 2);
  return (
    <>
      <p className="px-3 py-2 font-mono text-[12px] leading-5 break-words whitespace-pre-wrap">{visible(typeof args.path === "string" && (edits || name === "delete_file") ? args.path : describeCall(name, args))}</p>
      {note && <p className="px-3 pb-2 text-xs break-words text-muted">{note}</p>}
      {text !== null && (
        <ScrollBox className={box}>
          <WholeText text={visible(text)} />
        </ScrollBox>
      )}
      {changes && also?.say !== "emptyFile" && (
        <ScrollBox className={box}>
          {changes.map((c, i) => (
            <div key={i} className="border-b border-border last:border-b-0">
              {c.everywhere && <p className="px-3 py-1 text-xs text-muted">{t("everywhere")}</p>}
              <EditDiff before={c.before} after={c.after} maxLines={Infinity} path={name === "write_file" && typeof args.path === "string" ? args.path : undefined} wrap />
            </div>
          ))}
        </ScrollBox>
      )}
    </>
  );
}
