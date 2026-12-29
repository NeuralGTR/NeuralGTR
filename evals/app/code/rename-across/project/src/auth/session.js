import { getUserById } from "../users/store.js";

export function sessionUser(session) {
  return session.userId ? getUserById(session.userId) : null;
}
