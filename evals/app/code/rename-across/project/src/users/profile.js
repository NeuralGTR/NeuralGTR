import { getUserById } from "./store.js";

export function displayName(id) {
  return getUserById(id)?.name ?? "Unknown";
}
