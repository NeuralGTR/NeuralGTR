import { getUserById, getUserByIds } from "./store.js";

export function teamOf(id) {
  return getUserById(id)?.team ?? null;
}

export function teammates(ids) {
  return getUserByIds(ids).map((u) => u.name);
}
