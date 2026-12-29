import { formatter } from "@/lib/i18n/core";

/** How much an account keeps, as Settings says it: "12 kB", "3.4 MB". */
export function syncedSize(bytes: number): string {
  const kilobytes = bytes / 1024;
  return kilobytes < 1024
    ? formatter().number(Math.max(1, Math.round(kilobytes)), { style: "unit", unit: "kilobyte" })
    : formatter().number(kilobytes / 1024, { style: "unit", unit: "megabyte", maximumFractionDigits: 1 });
}
