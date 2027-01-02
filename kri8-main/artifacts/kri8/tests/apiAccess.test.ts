import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { after, test } from "node:test";
import { setAuthTokenGetter, setBaseUrl } from "@workspace/api-client-react";
import { fetchFriendsPage } from "../src/lib/friendsPage";

const originalFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = originalFetch;
  setBaseUrl(null);
  setAuthTokenGetter(null);
});

test("loading more connections uses the API origin and bearer token", async () => {
  const page = { friends: [], pendingReceived: [], pendingSent: [], nextCursor: null };
  let requested: { url: string; authorization: string | null } | undefined;
  globalThis.fetch = async (input, init) => {
    requested = { url: String(input), authorization: new Headers(init?.headers).get("authorization") };
    return Response.json(page);
  };
  setBaseUrl("https://api.example.test");
  setAuthTokenGetter(() => "session-token");

  assert.deepEqual(await fetchFriendsPage(17), page);
  assert.deepEqual(requested, {
    url: "https://api.example.test/api/social/friends?limit=50&cursor=17",
    authorization: "Bearer session-token",
  });
});

function sourceFilesMatching(pattern: RegExp): string[] {
  const root = path.resolve("src");
  return (readdirSync(root, { recursive: true }) as string[])
    .filter((file) => /\.tsx?$/.test(file))
    .filter((file) => pattern.test(readFileSync(path.join(root, file), "utf8")));
}

test("no page calls the API on the web app's own origin", () => {
  assert.deepEqual(sourceFilesMatching(/fetch\(\s*[`"']\/api/), []);
});

test("no query is cached under an empty key that invalidation cannot reach", () => {
  assert.deepEqual(sourceFilesMatching(/queryKey:\s*\[\s*\]/), []);
});
