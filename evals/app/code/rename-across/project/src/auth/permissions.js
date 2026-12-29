import { getUserById } from "../users/store.js";

export function canDeploy(id) {
  return getUserById(id)?.team === "core";
}
