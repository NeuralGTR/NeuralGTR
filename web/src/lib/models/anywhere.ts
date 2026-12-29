/**
 * Local Anywhere (docs/product/local-anywhere.md): the local models of the user's own computers, used from another
 * browser. Here: how such a model is named in the model list (`ext:anywhere<computer>:<model>`, labelled with the
 * computer's name), so everything that handles a user's own models handles these too. Reaching the computer is
 * lib/pairing/anywhere-client.ts; pure, so the model list and the prompts can use it without that code.
 */

import type { ModelInfo } from "@/lib/chat/api-client";
import { localLabel } from "@/lib/models/local-label";
import { externalModelId, parseExternalId } from "@/lib/models/providers";
import type { GuestOffer } from "@/lib/pairing/guests";

const PREFIX = "anywhere";
const ID = /^anywhere[a-z0-9]{8}$/;

/** A model a computer offers, by its own id there. */
export interface OfferedModel {
  id: string;
  context_length?: number;
  vision?: boolean;
  video?: boolean;
}

/** A computer this browser is connected to, as the model list needs it. */
export interface AnywhereComputer {
  /** Its connection id in model ids: `anywhere` and 8 letters or digits. */
  id: string;
  name: string;
  platform: string;
  models: OfferedModel[];
  /** This device is a guest of the computer's owner, with these terms (docs/product/local-anywhere.md#sharing-with-other-people). */
  guest?: GuestOffer;
}

/** The connection id for a pairing, from its room: the same room always gives the same one. */
export function anywhereId(room: string): string {
  let a = 2166136261;
  let b = 5381;
  for (const ch of room) {
    const c = ch.charCodeAt(0);
    a = Math.imul(a ^ c, 16777619) >>> 0;
    b = (Math.imul(b, 33) ^ c) >>> 0;
  }
  return PREFIX + [a, b].map((n) => n.toString(36).padStart(4, "0").slice(-4)).join("");
}

/** The computer and the model a chat's model id names, or null for any other model. */
export function anywhereModel(id: string | undefined): { computer: string; model: string } | null {
  const p = parseExternalId(id);
  return p && ID.test(p.connectionId) ? { computer: p.connectionId, model: p.model } : null;
}

export const isAnywhereModel = (m: Pick<ModelInfo, "id"> | undefined): boolean => anywhereModel(m?.id) !== null;

/** The model list's entries for these computers. */
export function anywhereModels(computers: readonly AnywhereComputer[]): ModelInfo[] {
  return computers.flatMap((c) => c.models.map((m) => ({ ...m, id: externalModelId(c.id, m.id), provider: { id: c.id, kind: "custom" as const, label: c.name } })));
}

/**
 * The provider name the wait line goes by (lib/chat/wait-status.ts): a model on one of the user's computers loads and
 * reads the chat there, so it gets the local models' words, never "their servers may be busy".
 */
export const waitLabel = (m: ModelInfo | undefined): string | undefined => (m && isAnywhereModel(m) ? localLabel("", m.provider!.label) : m?.provider?.label);
