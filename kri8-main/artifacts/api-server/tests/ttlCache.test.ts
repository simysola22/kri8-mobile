import assert from "node:assert/strict";
import { test } from "node:test";
import { createTtlCache } from "../src/lib/ttlCache.js";

test("TTL cache expires entries and stays within its size limit", async () => {
  let time = 0;
  let loads = 0;
  const cache = createTtlCache<number>({ ttlMs: 100, maxEntries: 2, now: () => time });
  const load = async () => ++loads;

  assert.equal(await cache.getOrLoad("a", load), 1);
  time = 99;
  assert.equal(await cache.getOrLoad("a", load), 1);
  time = 100;
  assert.equal(await cache.getOrLoad("a", load), 2);

  await cache.getOrLoad("b", load);
  await cache.getOrLoad("c", load); // evicts "a"
  assert.equal(await cache.getOrLoad("c", load), 4);
  assert.equal(await cache.getOrLoad("a", load), 5);
});
