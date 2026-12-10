import { discountFor } from "../pricing/discount.js";
import { roundMoney } from "../utils/money.js";

export function cartSubtotal(items) {
  return items.reduce((sum, item) => sum + item.price * item.quantity, 0);
}

export function cartTotal(items, customer) {
  const subtotal = cartSubtotal(items);
  return roundMoney(subtotal * (1 - discountFor(customer)));
}
