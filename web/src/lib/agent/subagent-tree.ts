/**
 * What all the subagents started for one message share (docs/product/code.md#subagents-of-subagents): how deep they may
 * nest, how many may start and how many tokens they may use together. One object is handed down the whole tree, so a
 * child can't get a fresh allowance by being started from somewhere else; the loop asks it before every start and
 * every model call.
 */

export interface TreeLimits {
  /** Levels under the main agent: 1 is no nesting, 2 lets a subagent start its own. */
  depth: number;
  /** Subagents started for one message, over every level; resuming one counts too. */
  total: number;
  /** Tokens (read + written) they may use together; 0 is no cap. */
  tokens: number;
}

export const DEFAULT_TREE_LIMITS: TreeLimits = { depth: 2, total: 24, tokens: 0 };
export const TREE_LIMIT_RANGE = { depth: { min: 1, max: 4 }, total: { min: 1, max: 100 } } as const;

export interface SubagentTree {
  readonly limits: TreeLimits;
  /** Why no more subagents may start, or null. */
  full: () => string | null;
  /** Takes a place for one more; says why not (and takes none) when the tree is full. */
  start: () => string | null;
  /** Adds the tokens of a subagent's step. */
  spend: (tokens: number) => void;
  /** Why a subagent must stop before its next model call (the tokens are used up), or null. */
  over: () => string | null;
}

export function subagentTree(limits: TreeLimits = DEFAULT_TREE_LIMITS): SubagentTree {
  let started = 0;
  let spent = 0;
  const over = () => (limits.tokens > 0 && spent >= limits.tokens ? `The subagents of this message have used their ${limits.tokens} tokens together (Settings → Code).` : null);
  const full = () =>
    over() ?? (started >= limits.total ? `Not started: ${limits.total} subagents were already started for this message, over every level. Do the rest yourself, or tell the user.` : null);
  return {
    limits,
    full,
    start: () => {
      const no = full();
      if (!no) started++;
      return no;
    },
    spend: (tokens) => void (spent += Math.max(0, tokens)),
    over,
  };
}
