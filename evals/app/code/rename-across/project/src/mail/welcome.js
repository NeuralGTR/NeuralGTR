import { getUserById } from "../users/store.js";

export function welcome(id) {
  const user = getUserById(id);
  return user ? `Welcome, ${user.name}!` : null;
}
