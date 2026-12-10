export function roundMoney(amount) {
  return Math.round(amount * 100) / 100;
}

export function formatMoney(amount, currency = "EUR") {
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(amount);
}
