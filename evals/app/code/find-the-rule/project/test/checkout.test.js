import assert from "node:assert/strict";
import { test } from "node:test";

import { orderTotal } from "../src/checkout/order.js";

const items = [{ price: 50, quantity: 2 }];

test("member discounts", () => {
  assert.equal(orderTotal(items, { tier: "gold" }).goods, 85);
  assert.equal(orderTotal(items, { tier: "silver" }).goods, 95);
  assert.equal(orderTotal(items, { tier: "platinum" }).goods, 80);
  assert.equal(orderTotal(items, {}).goods, 100);
});

test("shipping and tax are unchanged", () => {
  assert.equal(orderTotal(items, { tier: "gold" }).shipping, 8.5);
  assert.equal(orderTotal(items, {}).shipping, 15);
  assert.equal(orderTotal(items, {}).tax, 10);
});
