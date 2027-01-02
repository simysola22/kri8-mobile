import type { Idea, ListIdeasParams } from "@workspace/api-client-react";

/** Ideas requested per page in the dashboard. */
export const IDEAS_PAGE_SIZE = 100;
/** Largest page the API allows; used when everything is needed. */
const MAX_PAGE_SIZE = 200;

/** Idea with its full branch hierarchy attached. */
export type IdeaNode = Idea & { branches: IdeaNode[] };

type ListPage = (params: ListIdeasParams) => Promise<Idea[]>;

/** Ideas are listed newest first, so the last ID on a full page is the next cursor. */
export function nextIdeaCursor(page: Pick<Idea, "id">[], pageSize: number): number | undefined {
  return page.length >= pageSize ? page[page.length - 1]?.id : undefined;
}

/** Load every idea matching the filters, following pagination to the end. */
export async function fetchAllIdeas(listPage: ListPage, filters: ListIdeasParams = {}): Promise<Idea[]> {
  const ideas: Idea[] = [];
  let cursor: number | undefined;
  do {
    const page = await listPage({ ...filters, limit: MAX_PAGE_SIZE, cursor });
    ideas.push(...page);
    const next = nextIdeaCursor(page, MAX_PAGE_SIZE);
    if (next !== undefined && cursor !== undefined && next >= cursor) {
      throw new Error("Idea pagination did not advance");
    }
    cursor = next;
  } while (cursor !== undefined);
  return ideas;
}

/**
 * Attach branches to their parents. Every library idea appears exactly once
 * unless `roots` limits the result to those ideas and their descendants.
 */
export function buildIdeaTree(library: Idea[], roots?: Idea[]): IdeaNode[] {
  const ids = new Set(library.map((idea) => idea.id));
  const childrenByParent = new Map<number, Idea[]>();
  for (const idea of library) {
    if (idea.parentIdeaId == null) continue;
    const siblings = childrenByParent.get(idea.parentIdeaId);
    if (siblings) siblings.push(idea);
    else childrenByParent.set(idea.parentIdeaId, [idea]);
  }

  // Tracking visited ideas keeps corrupted parent cycles from looping forever.
  const visited = new Set<number>();
  const toNode = (idea: Idea): IdeaNode => {
    visited.add(idea.id);
    const branches: IdeaNode[] = [];
    for (const child of childrenByParent.get(idea.id) ?? []) {
      if (!visited.has(child.id)) branches.push(toNode(child));
    }
    return { ...idea, branches };
  };

  if (roots) return roots.map(toNode);
  const tree = library
    .filter((idea) => idea.parentIdeaId == null || !ids.has(idea.parentIdeaId))
    .map(toNode);
  for (const idea of library) {
    if (!visited.has(idea.id)) tree.push(toNode(idea));
  }
  return tree;
}

/** Load the filtered ideas together with all of their nested branches. */
export async function fetchIdeaTree(listPage: ListPage, rootFilters?: ListIdeasParams): Promise<IdeaNode[]> {
  if (!rootFilters) return buildIdeaTree(await fetchAllIdeas(listPage));
  const roots = await fetchAllIdeas(listPage, rootFilters);
  const library = roots.some((idea) => idea.branchCount > 0) ? await fetchAllIdeas(listPage) : roots;
  return buildIdeaTree(library, roots);
}

export function countIdeas(tree: IdeaNode[]): number {
  return tree.reduce((total, idea) => total + 1 + countIdeas(idea.branches), 0);
}
