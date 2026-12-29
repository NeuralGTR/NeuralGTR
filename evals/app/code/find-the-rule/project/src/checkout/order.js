import { shippingFor } from "../shipping/rates.js";
import { taxOn } from "../payments/tax.js";
import { cartTotal } from "./cart.js";

export function orderTotal(items, customer) {
  const goods = cartTotal(items, customer);
  return { goods, shipping: shippingFor(goods, customer), tax: taxOn(goods) };
}
