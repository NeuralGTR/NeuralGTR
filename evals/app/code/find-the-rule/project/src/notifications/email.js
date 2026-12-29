import { displayName } from "../users/profile.js";
import { formatMoney } from "../utils/money.js";

export function receipt(user, total) {
  return `Hi ${displayName(user)}, thanks for your order of ${formatMoney(total)}.`;
}
