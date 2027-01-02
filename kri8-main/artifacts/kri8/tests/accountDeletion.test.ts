import assert from "node:assert/strict";
import { test } from "node:test";
import { accountDeletionErrorMessage, isAccountAlreadyDeleted } from "../src/lib/accountDeletion";

test("only an explicit already-deleted answer counts as success", () => {
  assert.equal(isAccountAlreadyDeleted({ status: 401, data: { code: "ACCOUNT_DELETED" } }), true);
  // An expired session or a deletion still running must not sign the user out as if it worked.
  assert.equal(isAccountAlreadyDeleted({ status: 401, data: { error: "Unauthorized" } }), false);
  assert.equal(isAccountAlreadyDeleted({ status: 401, data: { code: "ACCOUNT_DELETION_IN_PROGRESS" } }), false);
  assert.equal(isAccountAlreadyDeleted(new TypeError("Failed to fetch")), false);
  assert.equal(isAccountAlreadyDeleted(null), false);
});

test("shows the server's explanation, or a connection message", () => {
  assert.equal(accountDeletionErrorMessage({ status: 502, data: { error: "Try again to finish." } }), "Try again to finish.");
  assert.match(accountDeletionErrorMessage(new TypeError("Failed to fetch")), /connection/);
});
