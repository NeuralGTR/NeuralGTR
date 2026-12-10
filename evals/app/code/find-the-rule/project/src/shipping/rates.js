/** Shipping is a share of the goods; gold members pay a smaller share. */
export const SHIPPING_SHARE = { standard: 0.15, gold: 0.1 };

export function shippingFor(goods, customer) {
  return Math.round(goods * (customer.tier === "gold" ? SHIPPING_SHARE.gold : SHIPPING_SHARE.standard) * 100) / 100;
}
