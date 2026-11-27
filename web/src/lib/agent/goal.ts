/**
 * Goal mode (`/goal <objective>`, docs/product/desktop.md#goal-mode): the agent keeps working on one objective across
 * turns. After each turn a short check (the same model, its own prompt) says whether the goal is met, blocked or not
 * yet; not yet sends the agent back with what's left. It ends when the goal is met or blocked, after `GOAL_ROUNDS`
 * turns, after two turns in a row that changed nothing (a stall), or when the user stops it or must answer.
 *
 * The lifecycle is one union with a pure transition (web/AGENTS.md); the host drives it (host.ts `send`).
 */

import type { AgentItem, RunEnd } from "./loop";

/** Most turns one goal runs, the first included. */
export const GOAL_ROUNDS = 10;
/** Turns in a row without an edit or command that worked, after which the goal stops as stalled. */
export const GOAL_STALL = 2;

export type GoalState =
  /** A turn is running toward the goal. `quiet`: turns in a row so far that changed nothing. */
  | { status: "working"; objective: string; round: number; quiet: number }
  /** The turn ended; the check is deciding whether to go on. */
  | { status: "checking"; objective: string; round: number; quiet: number }
  /** Ended: met, blocked (it needs the user), out of rounds, stalled, waiting on the user's answer, or stopped. */
  | { status: "done" | "blocked" | "limit" | "stalled" | "waiting" | "stopped"; objective: string; round: number; reason: string };

export type Verdict = { status: "done" | "continue" | "blocked"; reason: string; next: string };

export type GoalEvent =
  /** `progress`: the turn edited a file or ran a command that worked. */
  | { type: "turn-ended"; end: RunEnd; progress: boolean }
  | { type: "verdict"; verdict: Verdict }
  /** The check itself failed (the model is down, or answered something that isn't a verdict). */
  | { type: "check-failed"; error: string }
  | { type: "stop" };

export const startGoal = (objective: string): GoalState => ({ status: "working", objective, round: 1, quiet: 0 });

export const goalActive = (g: GoalState | undefined): boolean => g?.status === "working" || g?.status === "checking";

export function goalTransition(s: GoalState, e: GoalEvent): GoalState {
  if (e.type === "stop") return goalActive(s) ? { status: "stopped", objective: s.objective, round: s.round, reason: "Stopped by you." } : s;
  if (s.status === "working" && e.type === "turn-ended") {
    const base = { objective: s.objective, round: s.round };
    if (e.end === "stopped") return { ...base, status: "stopped", reason: "Stopped by you." };
    if (e.end === "plan") return { ...base, status: "waiting", reason: "The agent proposed a plan: approve it or reply to go on." };
    if (e.end === "error") return { ...base, status: "blocked", reason: "The turn ended with an error." };
    if (e.end === "limit") return { ...base, status: "blocked", reason: "A usage cap was reached (Settings → Code → Usage limits)." };
    const quiet = e.progress ? 0 : s.quiet + 1;
    if (quiet >= GOAL_STALL) return { ...base, status: "stalled", reason: `${GOAL_STALL} turns in a row changed nothing.` };
    return { ...base, status: "checking", quiet };
  }
  if (s.status === "checking" && e.type === "check-failed") return { status: "blocked", objective: s.objective, round: s.round, reason: `The goal check failed: ${e.error}` };
  if (s.status === "checking" && e.type === "verdict") {
    const base = { objective: s.objective, round: s.round };
    const { verdict: v } = e;
    if (v.status === "done") return { ...base, status: "done", reason: v.reason || "The goal is met." };
    if (v.status === "blocked") return { ...base, status: "blocked", reason: v.reason || "It needs you to go on." };
    if (s.round >= GOAL_ROUNDS) return { ...base, status: "limit", reason: `Not met after ${GOAL_ROUNDS} turns: ${v.reason}` };
    return { status: "working", objective: s.objective, round: s.round + 1, quiet: s.quiet };
  }
  return s;
}

/** The first message of a goal. */
export const goalMessage = (objective: string) =>
  `Work toward this goal until it is met, over as many steps as it takes: ${objective}\n\nCheck your work as you go (run the tests, the build or the program). When you believe it's met, show how you checked. If something only the user can give blocks you (a decision, a key, access), say exactly what.`;

/** Sent when the check says the goal isn't met yet. */
export const goalContinue = (v: Verdict, s: Extract<GoalState, { status: "working" }>) =>
  `(Sent by NeuralGTR Code, not the user.) Goal check, turn ${s.round} of ${GOAL_ROUNDS}: not met yet. ${v.reason}${v.next ? `\nNext: ${v.next}` : ""}\nKeep going toward the goal: ${s.objective}`;

/** Did a turn's items (after `from`) change anything: an edit, or a command that exited 0? */
export function madeProgress(items: readonly AgentItem[], from: number): boolean {
  return items.slice(from).some((it) => {
    if (it.kind !== "tool" || it.status !== "done") return false;
    if (it.edit) return true;
    if (it.name === "task" && it.args.edit === true) return true;
    return it.exitCode === 0 && ["run_command", "start_background"].includes(it.name);
  });
}

/** The check's prompt: the objective and the end of the work, asking for a verdict as JSON. */
export function goalCheckPrompt(objective: string, transcript: string): string {
  return [
    "You check whether a coding agent has met its goal. Judge only from the work below; be strict: tests or a run that shows it works count, a claim alone doesn't.",
    "",
    `Goal: ${objective}`,
    "",
    "The work so far (most recent last):",
    "<work>",
    transcript,
    "</work>",
    "",
    'Answer with one JSON object and nothing else: {"status": "done" | "continue" | "blocked", "reason": "one sentence", "next": "what to do next, if continue"}.',
    '"done": the goal is met and shown to work. "blocked": only the user can unblock it (a decision, a key, access, a question the agent asked). "continue": more work would get there.',
  ].join("\n");
}

/** Reads the check's answer: the JSON object, or a bare DONE / BLOCKED / CONTINUE first word. Null for anything else. */
export function parseVerdict(text: string): Verdict | null {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (json) {
    try {
      const v = JSON.parse(json) as Record<string, unknown>;
      const status = String(v.status ?? "").toLowerCase();
      if (status === "done" || status === "continue" || status === "blocked") return { status, reason: String(v.reason ?? "").slice(0, 400), next: String(v.next ?? "").slice(0, 400) };
    } catch {
      // Not JSON after all: try the first word.
    }
  }
  const word = text.trim().match(/^\W*(done|continue|blocked)\b[\s:.-]*([\s\S]*)/i);
  if (!word) return null;
  return { status: word[1].toLowerCase() as Verdict["status"], reason: word[2].trim().slice(0, 400), next: "" };
}

/** What the goal bar above the box says: the objective, then where it stands. */
export function goalLine(g: GoalState): { tone: "active" | "done" | "ended"; status: string } {
  switch (g.status) {
    case "working":
      return { tone: "active", status: `Turn ${g.round} of ${GOAL_ROUNDS}` };
    case "checking":
      return { tone: "active", status: `Checking the goal after turn ${g.round}…` };
    case "done":
      return { tone: "done", status: `Met after ${g.round} ${g.round === 1 ? "turn" : "turns"}: ${g.reason}` };
    default:
      return { tone: "ended", status: `Ended after ${g.round} ${g.round === 1 ? "turn" : "turns"}: ${g.reason} Send /goal again to go on.` };
  }
}
