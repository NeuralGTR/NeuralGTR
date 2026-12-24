import path from "node:path";

/** Checks on what a command carries (commands.ts). Each gives the value with its type, or says which field is wrong. */

export type Fields = Record<string, unknown>;

/** Ten minutes of speech as a 16 kHz WAV file with 16 bits, in Base64, and a little more: what one message to the host can hold. */
export const MAX_AUDIO = 27_000_000;

const wrong = (name: string): never => {
  throw new Error(`Not a valid command: ${name}`);
};

export const object = (v: unknown, name: string): Fields => (v && typeof v === "object" && !Array.isArray(v) ? (v as Fields) : wrong(name));
export const list = (v: unknown, name: string, max: number): unknown[] => (Array.isArray(v) && v.length <= max ? v : wrong(name));
export const text = (v: unknown, name: string, max: number): string => (typeof v === "string" && v.trim() && v.length <= max ? v : wrong(name));
export const bool = (v: unknown, name: string): boolean => (typeof v === "boolean" ? v : wrong(name));
export const whole = (v: unknown, name: string): number => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : wrong(name));
export const within = (v: unknown, name: string, least: number, most: number): number => (typeof v === "number" && v >= least && v <= most ? v : wrong(name));
export const oneOf = <T extends string>(v: unknown, all: readonly T[], name: string): T => (all.includes(v as T) ? (v as T) : wrong(name));
/** Missing or null is none. */
export const optional = <T>(v: unknown, read: (v: unknown) => T): T | undefined => (v === undefined || v === null ? undefined : read(v));

/** A file the user picked in the window's own dialog. */
export function place(v: unknown): string {
  const file = text(v, "path", 4096);
  if (!path.isAbsolute(file)) throw new Error("Not a valid command: path");
  return file;
}
