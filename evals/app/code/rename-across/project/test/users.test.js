import assert from "node:assert/strict";
import { test } from "node:test";

import { handleGetUser, handleGetUsers } from "../src/api/users.js";
import { getUserById, getUserByIds } from "../src/index.js";
import { auditLine } from "../src/audit/log.js";
import { headcount } from "../src/reports/teams.js";

test("lookups", () => {
  assert.equal(getUserById(2).name, "Grace");
  assert.deepEqual(getUserByIds([3, 9, 1]).map((u) => u.name), ["Linus", "Ada"]);
  assert.equal(handleGetUser({ id: "7" }).status, 404);
  assert.equal(handleGetUsers({ ids: ["1", "2"] }).body.length, 2);
  assert.equal(auditLine(1, "signed in"), "Ada signed in");
  assert.deepEqual(headcount([1, 2, 3]), { core: 2, web: 1 });
});
