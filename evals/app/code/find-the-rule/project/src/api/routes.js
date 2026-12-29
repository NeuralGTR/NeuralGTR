import { orderTotal } from "../checkout/order.js";

export function handleCheckout(request) {
  return { status: 200, body: orderTotal(request.items, request.customer) };
}
