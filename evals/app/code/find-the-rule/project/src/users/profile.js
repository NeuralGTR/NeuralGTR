export function displayName(user) {
  return [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;
}

export function isMember(user) {
  return ["silver", "gold", "platinum"].includes(user.tier);
}
