import type { ModelInfo } from "@/lib/chat/api-client";
import { isLocalLabel } from "@/lib/models/local-label";

/**
 * GTR models are left out of the model lists (picker, Code, defaults) until the v8 fine-tune is ready
 * (docs/models/model-versions.md): the served gtr-1-9b-ft-chat isn't good enough to offer. Set to false to
 * bring them back. Ids from the user's own providers are never hidden.
 */
export const GTR_HIDDEN = true;

/** The models to offer: everything served, minus GTR while `GTR_HIDDEN` is on. */
export const offeredModels = (list: ModelInfo[]): ModelInfo[] => (GTR_HIDDEN ? list.filter((m) => m.provider || !/^gtr-/.test(m.id)) : list);

/**
 * A model running on this computer in NeuralGTR Desktop (lib/models/local-models.ts): one of this device's own
 * connections, `local…` with a "This Mac: …" label. Nothing sent to it leaves the computer.
 */
export const isLocalModel = (m: Pick<ModelInfo, "provider">): boolean =>
  !!m.provider && m.provider.id.startsWith("local") && isLocalLabel(m.provider.label);

/**
 * The default model of each place among the ones we serve, best first: Qwen4 35B for both, then the model it
 * replaced there while a server still runs that one (docs/operations/hosting.md#more-open-models).
 */
const DEFAULTS: Record<"chat" | "code", RegExp[]> = { chat: [/^qwen4-35b/, /^qwen3\.6-35b/], code: [/^qwen4-35b/, /^qwen3\.8-27b/] };

/**
 * Which model a chat (or Code) uses after the model list loads (docs/product/web.md#research-models).
 * The saved choice stays if the server still has it, except that a research model is not
 * carried over from an earlier visit (`firstLoad`): someone has to pick it again, knowingly.
 * Otherwise, for chats, a model running on this computer comes first (local first, docs/product/direction.md):
 * nothing leaves the computer, so it is safe to pick unasked. Code keeps its default, which is known to work the
 * agent's tools. Then the place's default (`DEFAULTS`), then a GTR model, then the first other model we serve
 * (docs/product/web.md#hosted-open-models), and a research model only when nothing else is served.
 * The user's own external models (docs/product/providers.md) are never picked for them: a chat goes to
 * another company only when someone chose that model, so with only those listed the choice is left
 * to the user ("").
 * `keep` holds on to a saved choice that isn't listed right now: in the desktop app a local model that stopped (the
 * app restarted, say) stays the choice and is started again (lib/models/local-models.ts `chosenLocal`), instead of
 * the chat quietly moving to another model.
 */
export function chooseModel(list: ModelInfo[], current: string, firstLoad: boolean, place: "chat" | "code" = "chat", keep?: (id: string) => boolean): string {
  const saved = list.find((m) => m.id === current);
  if (!saved && current && keep?.(current)) return current;
  const own = list.filter((m) => !m.provider);
  const everyday = (m: ModelInfo) => !m.research;
  if (saved && !(saved.research && firstLoad && own.some(everyday))) return current;
  return (
    (place === "chat" ? list.find(isLocalModel) : undefined) ??
    DEFAULTS[place].map((d) => own.find((m) => everyday(m) && d.test(m.id))).find(Boolean) ??
    own.find((m) => everyday(m) && /^gtr-/.test(m.id)) ??
    own.find(everyday) ??
    own[0]
  )?.id ?? "";
}
