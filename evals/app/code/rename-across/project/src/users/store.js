const USERS = new Map([
  [1, { id: 1, name: "Ada", team: "core" }],
  [2, { id: 2, name: "Grace", team: "web" }],
  [3, { id: 3, name: "Linus", team: "core" }],
]);

/** One user by id, or null. */
export function getUserById(id) {
  return USERS.get(id) ?? null;
}

/** Several users by id, in the order asked, skipping unknown ids. */
export function getUserByIds(ids) {
  return ids.map((id) => USERS.get(id)).filter(Boolean);
}
