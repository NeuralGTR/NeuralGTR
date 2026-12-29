import { TIER_DISCOUNTS } from "./tiers.js";

export function discountFor(customer) {
  return TIER_DISCOUNTS[customer.tier] ?? 0;
}
