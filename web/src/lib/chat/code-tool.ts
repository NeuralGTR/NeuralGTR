/**
 * The code tool: GTR calls `run_python` (OpenAI function calling; the model server
 * renders it in the model's own tool format), the browser runs the code with
 * Pyodide, and the output goes back to GTR as the tool result for the final answer.
 * Fallback for models that answer with a plain ```python block at the end of a
 * reply instead of a tool call: that block is run the same way.
 */

/** Rounds of run-and-answer per user message. */
export const MAX_CODE_ROUNDS = 3;

/** Same spec as RUN_PYTHON in neuralgtr/synthetic/tooluse.py (what the fine-tune is trained on). */
export const RUN_PYTHON_TOOL = {
  type: "function",
  function: {
    name: "run_python",
    description:
      "Run Python 3 code (standard library, numpy, pandas, sympy) and return what it prints. Use it for every calculation that is not trivial mental math.",
    parameters: {
      type: "object",
      properties: { code: { type: "string", description: "Python code that prints the result" } },
      required: ["code"],
    },
  },
} as const;

/** The code of a run_python call (arguments are a JSON string; some servers send the bare code). */
export function toolCallCode(args: string): string | null {
  try {
    const parsed = JSON.parse(args) as { code?: unknown };
    return typeof parsed.code === "string" && parsed.code.trim() ? parsed.code : null;
  } catch {
    return args.trim() || null;
  }
}

/**
 * Tool-call arguments safe to send back to the server. A model can stop mid-call (a
 * runaway loop cut off at max tokens), leaving arguments that are not JSON; servers
 * such as llama-server then reject every later request in that chat. Broken
 * arguments are re-encoded as valid JSON.
 */
export function toolArguments(name: string, args: string): string {
  try {
    JSON.parse(args);
    return args;
  } catch {
    return name === "run_python" ? JSON.stringify({ code: toolCallCode(args) ?? "" }) : "{}";
  }
}

const BLOCK = /```(?:python|py)[^\n]*\n([\s\S]*?)```/g;

/**
 * The code to run from a reply, or null. Only a python block near the end counts:
 * the model was told to stop after the code it wants run, so code in the middle of
 * an answer (an example, a function the user asked for) is left alone.
 */
export function codeToRun(reply: string): string | null {
  const blocks = [...reply.matchAll(BLOCK)];
  const last = blocks.at(-1);
  if (!last || last.index === undefined) return null;
  const after = reply.slice(last.index + last[0].length).trim();
  if (after.length > 200) return null;
  const code = last[1].trim();
  // Code that defines things but never prints has no output to read back.
  if (!code || !/\bprint\s*\(|\n[^\s#][^\n]*$|^[^\s#][^\n=]*$/.test(code)) return null;
  return code;
}
