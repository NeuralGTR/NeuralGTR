import { cartTotal } from "../checkout/cart.js";

export function salesByTier(orders) {
  const out = {};
  for (const o of orders) out[o.customer.tier] = (out[o.customer.tier] ?? 0) + cartTotal(o.items, o.customer);
  return out;
}
