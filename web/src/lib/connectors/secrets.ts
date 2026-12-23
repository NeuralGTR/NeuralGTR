/** What is typed for an MCP server: env values and headers, one per line. */

/** `KEY=value` lines to values; a bare `KEY` is null (keep the stored value). Header lines may use `Key: value`. */
export function parseSecrets(text: string, headers: boolean): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = (headers ? /^([^=:\s]+)\s*[:=]\s*(.*)$/ : /^([^=\s]+)=(.*)$/).exec(line);
    if (m) out[m[1]] = m[2];
    else out[line] = null;
  }
  return out;
}

/** Headers typed for a new server: a line without a value names nothing that is stored yet, so it is left out. */
export const typedHeaders = (text: string): Record<string, string> => Object.fromEntries(Object.entries(parseSecrets(text, true)).filter((x): x is [string, string] => x[1] !== null));
