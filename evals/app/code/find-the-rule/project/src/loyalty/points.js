/** Points per currency unit spent, by tier. */
export const POINTS_PER_UNIT = { silver: 1, gold: 1.5, platinum: 2 };

export function pointsFor(total, customer) {
  return Math.floor(total * (POINTS_PER_UNIT[customer.tier] ?? 1));
}
