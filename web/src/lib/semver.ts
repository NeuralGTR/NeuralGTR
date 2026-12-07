/**
 * Version numbers (AGENTS.md, Versions and releases: Semantic Versioning). Shared by `ngtr upgrade` and the desktop
 * app's update notice on Linux.
 */

/** Whether `latest` is a newer version than `current` ("v0.1.0" or "0.1.0"), comparing major.minor.patch. */
export function newer(latest: string, current: string): boolean {
  const parts = (v: string) => v.replace(/^v/, "").split("-")[0].split(".").map((n) => Number(n) || 0);
  const [a, b] = [parts(latest), parts(current)];
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}
