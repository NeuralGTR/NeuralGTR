export const LOW_STOCK = 10;

export function isLow(item) {
  return item.stock < LOW_STOCK;
}
