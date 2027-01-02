import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import express from "express";
import { apiErrorHandler } from "../src/middlewares/errorHandler.js";

test("unhandled errors return safe JSON instead of an HTML stack trace", async () => {
  const logged: unknown[] = [];
  const app = express();
  app.use((req, _res, next) => {
    (req as unknown as { log: unknown }).log = { error: (value: unknown) => logged.push(value) };
    next();
  });
  app.use(express.json({ limit: "1kb" }));
  app.post("/echo", (_req, res) => { res.json({ ok: true }); });
  app.get("/crash", () => { throw new Error("postgres://user:secret@host failed"); });
  app.get("/forbidden", () => { throw Object.assign(new Error("origin detail"), { status: 403 }); });
  app.use(apiErrorHandler);

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = (body: string) =>
    fetch(`${url}/echo`, { method: "POST", headers: { "content-type": "application/json" }, body });

  try {
    const malformed = await post("{not json");
    assert.equal(malformed.status, 400);
    assert.deepEqual(await malformed.json(), { error: "Invalid request body" });
    assert.equal((await post(JSON.stringify({ text: "x".repeat(2000) }))).status, 413);
    assert.equal((await fetch(`${url}/forbidden`)).status, 403);
    assert.equal(logged.length, 0);

    const crash = await fetch(`${url}/crash`);
    assert.equal(crash.status, 500);
    assert.deepEqual(await crash.json(), { error: "Internal server error" });
    assert.equal(logged.length, 1);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
