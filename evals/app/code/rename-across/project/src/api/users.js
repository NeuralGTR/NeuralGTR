import { getUserById, getUserByIds } from "../users/store.js";

export function handleGetUser(params) {
  const user = getUserById(Number(params.id));
  return user ? { status: 200, body: user } : { status: 404, body: { error: "not found" } };
}

export function handleGetUsers(params) {
  return { status: 200, body: getUserByIds(params.ids.map(Number)) };
}
