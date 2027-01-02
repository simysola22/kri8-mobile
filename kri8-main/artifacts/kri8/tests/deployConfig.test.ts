import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("the web deploy installs exactly the tested dependency versions", () => {
  const config = JSON.parse(readFileSync("vercel.json", "utf8"));
  // pnpm 9 ignores the overrides in pnpm-workspace.yaml, including security
  // fixes, and rejects the lockfile. Pin pnpm 10 instead of relying on Vercel.
  assert.match(config.installCommand, /pnpm@10\.\d+\.\d+ install --frozen-lockfile$/);
  assert.match(config.buildCommand, /pnpm@10\.\d+\.\d+ /);
  assert.doesNotMatch(config.buildCommand, /install/);
});
