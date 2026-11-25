import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  startRegistration,
  WebAuthnAbortService,
  WebAuthnError,
} from "@simplewebauthn/browser";
import type { PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/browser";

import { api } from "./client";
import type { PasskeyInfo, PublicUser } from "./types";

/** Browser side of passkeys (docs/product/accounts.md#passkeys): the WebAuthn prompts, then our routes check the answer. */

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

/**
 * Passkey autofill (WebAuthn conditional mediation): while the sign-in form is open, the browser
 * offers the site's passkeys in the email field's autofill list (`autocomplete="username webauthn"`),
 * so a passkey is the first thing offered without a separate button. Resolves when one is picked;
 * null when the browser can't do this or the prompt ended without a pick (the explicit button and
 * leaving the form both cancel it). Only our server's answer to a picked passkey is an error. Picking one more than 5 minutes after the form opened fails with
 * "expired"; the caller then arms it again.
 */
export async function signInWithPasskeyAutofill(): Promise<PublicUser | null> {
  if (!passkeysSupported() || !(await browserSupportsWebAuthnAutofill())) return null;
  const { options } = await api<{ options: PublicKeyCredentialRequestOptionsJSON }>("/api/auth/passkey", { body: { action: "options" } });
  let response;
  try {
    response = await startAuthentication({ optionsJSON: options, useBrowserAutofill: true });
  } catch {
    // The quiet prompt was cancelled, declined or isn't offered here: nothing to tell the user, who
    // can still type a password or press the passkey button.
    return null;
  }
  const { user } = await api<{ user: PublicUser }>("/api/auth/passkey", { body: { action: "verify", response } });
  return user;
}

/** Stops a pending passkey autofill (the form is closing). */
export const cancelPasskeyAutofill = () => WebAuthnAbortService.cancelCeremony();

/** Adds a passkey to the signed-in account (the password confirms it is the owner). */
export async function addPasskey(password: string): Promise<PasskeyInfo> {
  const { options } = await api<{ options: PublicKeyCredentialCreationOptionsJSON }>("/api/account/passkeys", {
    body: { action: "options", password },
  });
  const response = await startRegistration({ optionsJSON: options });
  const { passkey } = await api<{ passkey: PasskeyInfo }>("/api/account/passkeys", { body: { action: "verify", response } });
  return passkey;
}
