import assert from "node:assert/strict";
import { test } from "node:test";
import type { Idea, ListIdeasParams } from "@workspace/api-client-react";
import { buildIdeaTree, countIdeas, fetchAllIdeas, fetchIdeaTree, nextIdeaCursor } from "../src/lib/ideaPages";

function idea(id: number, parentIdeaId: number | null = null, branchCount = 0): Idea {
  return { id, title: `Idea ${id}`, parentIdeaId, branchCount, isUsed: false } as Idea;
}

/** Mimics GET /api/ideas: newest first, filtered, limited and cursor based. */
function fakeApi(library: Idea[]) {
  const requests: ListIdeasParams[] = [];
  return {
    requests,
    listPage: async (params: ListIdeasParams) => {
      requests.push(params);
      return library
        .filter((item) => params.parent_id !== null || item.parentIdeaId === null)
        .filter((item) => params.cursor === undefined || item.id < params.cursor)
        .sort((a, b) => b.id - a.id)
        .slice(0, params.limit ?? 100);
    },
  };
}

test("loads every idea beyond the first page", async () => {
  const api = fakeApi(Array.from({ length: 450 }, (_, index) => idea(index + 1)));
  const ideas = await fetchAllIdeas(api.listPage, { parent_id: null });
  assert.equal(new Set(ideas.map((item) => item.id)).size, 450);
  assert.deepEqual(api.requests.map((request) => request.cursor), [undefined, 251, 51]);
  assert.ok(api.requests.every((request) => request.parent_id === null));
});

test("stops instead of looping when pagination does not advance", async () => {
  const page = Array.from({ length: 200 }, (_, index) => idea(200 - index));
  await assert.rejects(fetchAllIdeas(async () => page), /did not advance/);
});

test("export contains nested branches at every level", async () => {
  const api = fakeApi([idea(1, null, 1), idea(2, 1, 1), idea(3, 2), idea(4)]);
  const tree = await fetchIdeaTree(api.listPage);
  assert.equal(countIdeas(tree), 4);
  const root = tree.find((node) => node.id === 1);
  assert.equal(root?.branches[0]?.id, 2);
  assert.equal(root?.branches[0]?.branches[0]?.id, 3);
});

test("a filtered export keeps its roots and only their branches", async () => {
  const api = fakeApi([idea(1, null, 1), idea(2, 1), idea(3, null, 1), idea(4, 3)]);
  const tree = await fetchIdeaTree(
    async (params) => (await api.listPage(params)).filter((item) => !params.search || item.id === 1),
    { parent_id: null, search: "Idea 1" },
  );
  assert.deepEqual(tree.map((node) => node.id), [1]);
  assert.equal(countIdeas(tree), 2);
});

test("orphaned and cyclic legacy records are exported once", () => {
  const tree = buildIdeaTree([idea(1, 99), idea(2, 3), idea(3, 2)]);
  assert.equal(countIdeas(tree), 3);
});

test("a cursor is offered only after a full page", () => {
  assert.equal(nextIdeaCursor([idea(5), idea(4)], 2), 4);
  assert.equal(nextIdeaCursor([idea(5)], 2), undefined);
  assert.equal(nextIdeaCursor([], 2), undefined);
});
