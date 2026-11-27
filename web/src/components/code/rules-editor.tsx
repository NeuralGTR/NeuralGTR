"use client";

import { useState } from "react";

import { CloseIcon } from "@/components/ui/icons";
import { cleanTarget, formatStatement, parseStatement, type Effect } from "@/lib/agent/policy";

/**
 * An ordered list of permission rules (lib/agent/policy.ts) with a field to add one at the end: a project's in the
 * Inspector, your own in Settings → Code. The last rule that matches a call decides it, so adding a rule that is
 * already there moves it to the end.
 */
export function RulesEditor({ rules, onChange, empty }: { rules: readonly string[]; onChange: (rules: string[]) => void; empty: string }) {
  const [effect, setEffect] = useState<Effect>("allow");
  const [draft, setDraft] = useState("");
  const [error, setError] = useState(false);
  const add = () => {
    if (!draft.trim()) return;
    const target = cleanTarget(draft);
    if (!target) return setError(true);
    const rule = formatStatement({ effect, target });
    onChange([...rules.filter((r) => r !== rule), rule]);
    setDraft("");
  };
  return (
    <div>
      {rules.length ? (
        <ol className="flex flex-col gap-1">
          {rules.map((r) => {
            const s = parseStatement(r);
            if (!s) return null;
            return (
              <li key={r} className="flex min-h-8 items-center gap-2">
                <span className={`w-12 shrink-0 text-xs font-medium ${s.effect === "deny" ? "text-danger" : "text-muted"}`}>{s.effect === "deny" ? "Deny" : "Allow"}</span>
                <code className="min-w-0 flex-1 truncate font-mono text-[13px]">{s.target}</code>
                <button
                  type="button"
                  aria-label={`Remove ${r}`}
                  onClick={() => onChange(rules.filter((x) => x !== r))}
                  className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-foreground"
                >
                  <CloseIcon size={13} />
                </button>
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-sm text-muted">{empty}</p>
      )}
      <form
        className="mt-1.5 flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <select
          value={effect}
          onChange={(e) => setEffect(e.target.value as Effect)}
          aria-label="Allow or deny"
          className="min-h-9 shrink-0 rounded-lg border border-border bg-transparent px-2 text-sm outline-none focus:border-foreground/40"
        >
          <option value="allow">Allow</option>
          <option value="deny">Deny</option>
        </select>
        <input
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(false);
          }}
          placeholder="npm test, git push *, mcp__github__*"
          aria-label="Rule to add"
          aria-invalid={error}
          className="min-h-9 min-w-0 flex-1 basis-40 rounded-lg border border-border bg-transparent px-3 font-mono text-[13px] outline-none focus:border-foreground/40 aria-invalid:border-danger"
        />
        <button type="submit" disabled={!draft.trim()} className="min-h-9 shrink-0 rounded-full px-3 text-sm text-muted hover:bg-hover hover:text-foreground disabled:opacity-40">
          Add
        </button>
      </form>
      {error && (
        <p className="mt-1 text-xs text-danger">
          A rule is a command (optionally with *; no ;, &amp;, |, $ or redirects), a tool name like delete_file or mcp__github__*, or command(…) for a program named like a tool.
        </p>
      )}
    </div>
  );
}
