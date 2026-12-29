import type { ModelInfo } from "@/lib/chat/api-client";
import { isLocalLabel } from "@/lib/models/local-label";
import { isExternalModel } from "@/lib/models/providers";

/**
 * GTR models are left out of the model lists (picker, Code, defaults) until the v8 fine-tune is ready
 * (docs/models/model-versions.md): the served gtr-1-9b-ft-chat isn't good enough to offer. Set to false to
 * bring them back. Ids from the user's own providers are never hidden.
 */
export const GTR_HIDDEN = true;

/** The models to offer: everything served, minus GTR while `GTR_HIDDEN` is on. */
export const offeredModels = (list: ModelInfo[]): ModelInfo[] => (GTR_HIDDEN ? list.filter((m) => m.provider || !/^gtr-/.test(m.id)) : list);

/**
 * A model that runs on this computer in NeuralGTR Desktop (lib/models/local-models.ts): one of this device's own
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
 * Otherwise, for chats, a model on this computer comes first (local first, docs/product/direction.md):
 * nothing leaves the computer, so it is safe to pick unasked. Code keeps its default, which is known to work the
 * agent's tools. Then the place's default (`DEFAULTS`), then a GTR model, then the first other model we serve
 * (docs/product/web.md#hosted-open-models), and a research model only when nothing else is served.
 * The user's own external models (docs/product/providers.md) are never picked for them: a chat goes to
 * another company only when someone chose that model, so with only those listed the choice is left
 * to the user ("").
 * A saved choice that isn't listed right now stays when another pick would send the chat somewhere else: a model of the
 * user's own connections or computers (its server or the account is off, the keychain is still being read, or it was
 * removed), and one of ours while none of ours is listed. The picker says it can't be reached (`isMissing`) and so does
 * a message; only the user moves the chat to another provider (docs/product/providers.md#connections). One of ours that
 * isn't served any more gives way to another of ours.
 */
export function chooseModel(list: ModelInfo[], current: string, firstLoad: boolean, place: "chat" | "code" = "chat"): string {
  const saved = list.find((m) => m.id === current);
  const own = list.filter((m) => !m.provider);
  if (!saved && current && (isExternalModel(current) || !own.length)) return current;
  const everyday = (m: ModelInfo) => !m.research;
  if (saved && !(saved.research && firstLoad && own.some(everyday))) return current;
  return (
    (place === "chat" && !current ? list.find(isLocalModel) : undefined) ??
    DEFAULTS[place].map((d) => own.find((m) => everyday(m) && d.test(m.id))).find(Boolean) ??
    own.find((m) => everyday(m) && /^gtr-/.test(m.id)) ??
    own.find(everyday) ??
    own[0]
  )?.id ?? "";
}

/** The chosen model isn't in the list that has loaded: its server can't be reached, or its connection is gone. */
export const isMissing = (list: Pick<ModelInfo, "id">[], chosen: string): boolean => !!chosen && list.length > 0 && !list.some((m) => m.id === chosen);

/** After the chosen local model was deleted: another one on this computer, else the choice stays (and is missing). */
export const afterDeleted = (list: ModelInfo[], deleted: string): string => list.find((m) => m.id !== deleted && isLocalModel(m))?.id ?? deleted;
