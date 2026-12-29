export const TAX_RATE = 0.1;

export function taxOn(amount) {
  return Math.round(amount * TAX_RATE * 100) / 100;
}
