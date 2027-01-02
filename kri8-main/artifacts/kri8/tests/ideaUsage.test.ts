import assert from "node:assert/strict";
import { test } from "node:test";
import { toggleUsedUpdate } from "../src/lib/ideaUsage";

test("marking an idea used sends a calendar date, not a timestamp", () => {
  const update = toggleUsedUpdate(false, new Date("2027-01-02T23:59:59.999Z"));
  assert.deepEqual(update, { isUsed: true, usedDate: "2027-01-02" });
  assert.deepEqual(toggleUsedUpdate(undefined, new Date("2027-03-04T00:00:00Z")).usedDate, "2027-03-04");
});

test("the default date matches the format the API accepts", () => {
  assert.match(toggleUsedUpdate(false).usedDate ?? "", /^\d{4}-\d{2}-\d{2}$/);
});

test("marking an idea unused clears the saved date", () => {
  assert.deepEqual(toggleUsedUpdate(true), { isUsed: false, usedDate: null });
});
