// Every lookup by id goes through getUserById so the audit sees it.
import { getUserById } from "../users/store.js";

export function auditLine(id, action) {
  return `${getUserById(id)?.name ?? `#${id}`} ${action}`;
}
