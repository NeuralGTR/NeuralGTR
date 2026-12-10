import { getUserByIds } from "../users/store.js";

export function headcount(ids) {
  const out = {};
  for (const u of getUserByIds(ids)) out[u.team] = (out[u.team] ?? 0) + 1;
  return out;
}
