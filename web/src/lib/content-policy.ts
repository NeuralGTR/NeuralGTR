/**
 * Per-deployment content setting (`NEURALGTR_CONTENT_POLICY`). NeuralGTR itself is
 * adds no content rules apart from the CSAM block, which lives in the model's data and is always on.
 * A hosting channel whose terms forbid obscene material (docs/operations/hosting.md) sets
 * `no-explicit`, which asks the model to keep sexual content non-graphic. Unset (the
 * default, and what local use runs) changes nothing. It covers only the models this deployment hosts (the host's terms
 * are why it exists): the user's own providers and models on their own computer follow their own rules (AGENTS.md).
 */
export type ContentPolicy = "none" | "no-explicit";

export const NO_EXPLICIT_INSTRUCTION =
  "This deployment does not show sexually explicit content. Keep sexual topics non-graphic: " +
  "sex education, health, relationships and romance are fine, explicit sexual descriptions are not.";

/** The policy for one request: the deployment's for a model it hosts, none for the user's own (`external`). */
export const policyFor = (policy: ContentPolicy, external: boolean): ContentPolicy => (external ? "none" : policy);

export function parsePolicy(value: string | undefined): ContentPolicy {
  return value?.trim() === "no-explicit" ? "no-explicit" : "none";
}

type Message = { role: string; content: unknown };

/** The messages with the policy's instruction added to the system message (one is added if missing). */
export function applyPolicy<M extends Message>(messages: M[], policy: ContentPolicy): M[] {
  if (policy === "none") return messages;
  const first = messages[0];
  if (first?.role === "system" && typeof first.content === "string") {
    const content = first.content ? `${first.content}\n\n${NO_EXPLICIT_INSTRUCTION}` : NO_EXPLICIT_INSTRUCTION;
    return [{ ...first, content }, ...messages.slice(1)];
  }
  if (first?.role === "system" && Array.isArray(first.content)) {
    // Chat templates want one system message, first: add a text part to it.
    const content = [...first.content, { type: "text", text: `\n\n${NO_EXPLICIT_INSTRUCTION}` }];
    return [{ ...first, content }, ...messages.slice(1)];
  }
  return [{ role: "system", content: NO_EXPLICIT_INSTRUCTION } as M, ...messages];
}
