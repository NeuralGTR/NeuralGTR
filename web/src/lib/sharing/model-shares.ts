/**
 * Shared models (docs/product/sharing.md#shared-models): a provider connection kept in one account (a provider key, or
 * the address of a model server a person or a business runs) offered to other accounts by an invite link, with a daily
 * request limit per person. Members use the models in their own NeuralGTR; the key never leaves the server. Shared types
 * and limits for the browser and the server (the store is lib/server/sharing/model-shares.ts).
 */

export const MODEL_SHARE_LIMITS = {
  /** Shares one account may own. */
  sharesPerOwner: 10,
  /** People in one share, at most (the owner may set fewer). */
  members: 200,
  /** Requests a day per person, at most (0 means no limit). */
  perDay: 100_000,
  name: 60,
  models: 50,
};

export const DEFAULT_MODEL_SHARE = { perDay: 200, maxMembers: 20 };

/** A share as its owner sees it. */
export interface OwnedModelShare {
  id: string;
  name: string;
  /** The account connection it offers (`ext:` ids keep the owner's connection id private to the owner). */
  connection: string;
  connectionLabel: string;
  models: string[];
  perDay: number;
  maxMembers: number;
  /** The invite link's token, or null when the link is off. */
  token: string | null;
  members: {
    id: string;
    name: string;
    email: string;
    addedAt: number;
    usedToday: number;
  }[];
  createdAt: number;
}

/** A share as a member sees it. */
export interface JoinedModelShare {
  id: string;
  name: string;
  owner: string;
  models: string[];
  perDay: number;
  usedToday: number;
}

/** What an invite link shows before joining. */
export interface ModelShareInvite {
  id: string;
  name: string;
  owner: string;
  /**
   * The provider the messages go to (its name, such as OpenAI), so the person knows before joining; null for a server the
   * owner runs (a custom endpoint, Ollama, LM Studio), whose address isn't shown to other people.
   */
  provider: string | null;
  models: string[];
  perDay: number;
  /** Already in it (the owner, or a member opening the link again). */
  joined: boolean;
}

/** The address an invite link has: the token stays in the fragment, so it never reaches a server log. */
export const modelShareLink = (origin: string, token: string) => `${origin}/join/models#${token}`;
