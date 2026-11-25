import { browserSupportsWebAuthn, startAuthentication, startRegistration, WebAuthnError } from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";

import { api } from "./client";
import type { PasskeyInfo, PublicUser } from "./types";

/** Browser side of passkeys (docs/accounts.md#passkeys): the WebAuthn prompts, then our routes check the answer. */

export const passkeysSupported = () => typeof window !== "undefined" && browserSupportsWebAuthn();

/** A readable message for a WebAuthn failure (cancelled, timed out, already added). */
export function passkeyError(e: unknown): string {
  if (e instanceof WebAuthnError) {
    if (e.code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED") return "That passkey is already added to your account.";
    if (e.code === "ERROR_CEREMONY_ABORTED") return "Cancelled.";
  }
  const name = e instanceof Error ? e.name : "";
  if (name === "NotAllowedError" || name === "AbortError") return "The passkey prompt was closed or timed out.";
  if (name === "SecurityError") return "Passkeys don't work on this address. Use the site's https address.";
  return e instanceof Error ? e.message : String(e);
}

/** Signs in with a passkey the browser or password manager offers for this site. */
export async function signInWithPasskey(): Promise<PublicUser> {
  const { options } = await api<{ options: PublicKeyCredentialRequestOptionsJSON }>("/api/auth/passkey", { body: { action: "options" } });
  const response = await startAuthentication({ optionsJSON: options });
  const { user } = await api<{ user: PublicUser }>("/api/auth/passkey", { body: { action: "verify", response } });
  return user;
}

/** Adds a passkey to the signed-in account (the password confirms it is the owner). */
export async function addPasskey(password: string): Promise<PasskeyInfo> {
  const { options } = await api<{ options: PublicKeyCredentialCreationOptionsJSON }>("/api/account/passkeys", {
    body: { action: "options", password },
  });
  const response = await startRegistration({ optionsJSON: options });
  const { passkey } = await api<{ passkey: PasskeyInfo }>("/api/account/passkeys", { body: { action: "verify", response } });
  return passkey;
}
