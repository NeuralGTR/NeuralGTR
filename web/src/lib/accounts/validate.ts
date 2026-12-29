/** Input rules shared by the account forms (browser) and the routes (server). */
import { translator } from "@/lib/i18n/core";

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 256;
export const NAME_MAX = 80;

/** Lowercased, trimmed email, or null when it is not one. */
export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const email = input.trim().toLowerCase();
  if (email.length > 254) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

/** Why a new password is not accepted, or null when it is fine (NIST 800-63B: length, not composition rules). */
export function passwordProblem(password: unknown, email?: string): string | null {
  const t = translator("account");
  if (typeof password !== "string" || password.length < PASSWORD_MIN) return t("password.tooShort", { min: PASSWORD_MIN });
  if (password.length > PASSWORD_MAX) return t("password.tooLong", { max: PASSWORD_MAX });
  if (/^(.)\1+$/.test(password)) return t("password.repeated");
  const lower = password.toLowerCase();
  if (email && lower.includes(email.split("@")[0]) && email.split("@")[0].length >= 4) {
    return t("password.hasEmail");
  }
  if (COMMON.has(lower)) return t("password.common");
  return null;
}

/** A display name: trimmed, control characters dropped, at most NAME_MAX characters. */
export function cleanName(input: unknown): string {
  if (typeof input !== "string") return "";
  return input.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, NAME_MAX);
}

/** The most common passwords of at least PASSWORD_MIN characters (breach lists). */
const COMMON = new Set([
  "1234567890",
  "12345678910",
  "123456789a",
  "0123456789",
  "qwertyuiop",
  "1q2w3e4r5t",
  "password123",
  "password1234",
  "iloveyou123",
  "qwerty123456",
  "abcdefghij",
  "passw0rd123",
  "1qaz2wsx3edc",
  "football123",
  "princess123",
  "letmein1234",
  "welcome123",
  "administrator",
]);
