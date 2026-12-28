import {
  useQuery,
  useMutation,
  useQueryClient,
  useInfiniteQuery,
} from '@tanstack/react-query';
import { useAuth } from '@clerk/expo';
import type { Idea, IdeaDetail, IdeaInput, IdeaUpdate, IdeaStats } from '@/types';
import { enqueue } from '@/stores/offlineQueue';

const BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'https://kri8-obvh.onrender.com';

function createIdempotencyKey(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
}

function isNetworkError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  if (!(error instanceof Error)) return false;
  return /network request failed|failed to fetch|network error|timeout/i.test(error.message);
}

function shouldQueueError(error: unknown): boolean {
  if (isNetworkError(error)) return true;
  if (!(error instanceof Error)) return false;
  const status = (error as Error & { status?: unknown }).status;
  return typeof status === 'number' && (status === 408 || status === 425 || status === 429 || status >= 500);
}

async function apiFetch<T>(
  path: string,
  getToken: () => Promise<string | null | undefined>,
  options?: RequestInit,
): Promise<T> {
  const token = await getToken();
  if (!token) {
    const error = new Error(`Authentication required: ${path}`);
    Object.assign(error, { status: 401 });
    throw error;
  }
  const res = await fetch(`${BASE}/api${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options?.headers as Record<string, string> | undefined),
    },
  });
  if (!res.ok) {
    const error = new Error(`API error ${res.status}: ${path}`);
    Object.assign(error, { status: res.status });
    throw error;
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}


async function apiFetchPage<T>(
  path: string,
  getToken: () => Promise<string | null | undefined>,
): Promise<{ items: T[]; nextCursor: number | null }> {
  const token = await getToken();
  if (!token) throw new Error(`Authentication required: ${path}`);
  const response = await fetch(`${BASE}/api${path}`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  if (!response.ok) throw new Error(`API error ${response.status}: ${path}`);
  const items = await response.json() as T[];
  const rawCursor = response.headers.get('X-Next-Cursor');
  const nextCursor = rawCursor && /^[1-9]\d*$/.test(rawCursor) ? Number(rawCursor) : null;
  return { items, nextCursor: nextCursor !== null && Number.isSafeInteger(nextCursor) ? nextCursor : null };
}

// ── Query keys ────────────────────────────────────────────────
export const ideaKeys = {
  all: (accountId?: string | null) => ['ideas', accountId] as const,
  listPrefix: (accountId?: string | null) => ['ideas', accountId, 'list'] as const,
  list: (filters?: Record<string, unknown>, accountId?: string | null) => ['ideas', accountId, 'list', filters] as const,
  detail: (id: number, accountId?: string | null) => ['ideas', accountId, 'detail', id] as const,
  branches: (id: number, accountId?: string | null) => ['ideas', accountId, 'branches', id] as const,
  stats: (accountId?: string | null) => ['ideas', accountId, 'stats'] as const,
  recentPrefix: (accountId?: string | null) => ['ideas', accountId, 'recent'] as const,
  recent: (limit?: number, accountId?: string | null) => ['ideas', accountId, 'recent', limit] as const,
  calendar: (month: string, accountId?: string | null) => ['ideas', accountId, 'calendar', month] as const,
};

function patchIdeaCaches(qc: ReturnType<typeof useQueryClient>, id: number, update: Partial<Idea>, accountId?: string | null) {
  qc.setQueriesData({ queryKey: ideaKeys.listPrefix(accountId) }, (old: any) => {
    if (!old || !Array.isArray(old.pages)) return old;
    return { ...old, pages: old.pages.map((page: any[]) => page.map((idea: any) => idea.id === id ? { ...idea, ...update } : idea)) };
  });
  qc.setQueriesData({ queryKey: ideaKeys.recentPrefix(accountId) }, (old: any) =>
    Array.isArray(old) ? old.map((idea: any) => idea.id === id ? { ...idea, ...update } : idea) : old,
  );
}

function removeIdeaFromCaches(qc: ReturnType<typeof useQueryClient>, id: number, accountId?: string | null) {
  qc.setQueriesData({ queryKey: ideaKeys.listPrefix(accountId) }, (old: any) => {
    if (!old || !Array.isArray(old.pages)) return old;
    return { ...old, pages: old.pages.map((page: any[]) => page.filter((idea: any) => idea.id !== id)) };
  });
  qc.setQueriesData({ queryKey: ideaKeys.recentPrefix(accountId) }, (old: any) =>
    Array.isArray(old) ? old.filter((idea: any) => idea.id !== id) : old,
  );
}

// ── Hooks ─────────────────────────────────────────────────────

export function useIdeas(filters?: { search?: string; is_used?: boolean }) {
  const { getToken, userId: accountId } = useAuth();
  const params = new URLSearchParams();
  if (filters?.search) params.set('search', filters.search);
  if (filters?.is_used !== undefined) params.set('is_used', String(filters.is_used));

  return useInfiniteQuery({
    queryKey: ideaKeys.list({ ...filters, pageSize: 30 }, accountId),
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) => {
      const pageParams = new URLSearchParams(params);
      pageParams.set('limit', '30');
      if (pageParam !== undefined) pageParams.set('cursor', String(pageParam));
      return apiFetch<Idea[]>(`/ideas?${pageParams.toString()}`, getToken);
    },
    getNextPageParam: (lastPage) =>
      lastPage.length === 30 ? lastPage[lastPage.length - 1]?.id : undefined,
    placeholderData: (previousData) => previousData,
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
}

export function useIdeaDetail(id: number) {
  const { getToken, userId: accountId } = useAuth();
  return useQuery({
    queryKey: ideaKeys.detail(id, accountId),
    queryFn: () => apiFetch<IdeaDetail>(`/ideas/${id}`, getToken),
  });
}

export function useIdeaBranches(id: number) {
  const { getToken, userId: accountId } = useAuth();
  return useInfiniteQuery({
    queryKey: ideaKeys.branches(id, accountId),
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: '50' });
      if (pageParam !== undefined) params.set('cursor', String(pageParam));
      return apiFetchPage<Idea>(`/ideas/${id}/branches?${params.toString()}`, getToken);
    },
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: Number.isSafeInteger(id) && id > 0,
    staleTime: 30_000,
  });
}

export function useIdeaStats() {
  const { getToken, userId: accountId } = useAuth();
  return useQuery({
    queryKey: ideaKeys.stats(accountId),
    queryFn: () => apiFetch<IdeaStats>('/ideas/stats', getToken),
  });
}

export function useRecentIdeas(limit = 10) {
  const { getToken, userId: accountId } = useAuth();
  return useQuery({
    queryKey: ideaKeys.recent(limit, accountId),
    queryFn: () =>
      apiFetch<Idea[]>(`/ideas/recent?limit=${limit}`, getToken),
  });
}

export function useCalendarIdeas(month: string) {
  const { getToken, userId: accountId } = useAuth();
  return useQuery({
    queryKey: ideaKeys.calendar(month, accountId),
    queryFn: () =>
      apiFetch<Idea[]>(`/ideas/calendar?month=${month}`, getToken),
    enabled: !!month,
  });
}

export function useCreateIdea() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (input: IdeaInput) => {
      const idempotencyKey = createIdempotencyKey();
      try {
        return await apiFetch<Idea>('/ideas', getToken, {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify(input),
        });
      } catch (err) {
        // Queue transport and transient server failures. Validation and auth
        // errors are surfaced immediately instead of replaying forever.
        if (shouldQueueError(err)) {
          const queued = enqueue({ method: 'POST', path: '/ideas', body: input, idempotencyKey });
          return { queuedOffline: true as const, queueId: queued.id };
        }
        throw err;
      }
    },
    onSuccess: (result) => {
      if (!('queuedOffline' in result)) {
        void qc.invalidateQueries({ queryKey: ideaKeys.all(accountId) });
      }
    },
  });
}

export function useUpdateIdea() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, update }: { id: number; update: IdeaUpdate }) => {
      try {
        return await apiFetch<Idea>(`/ideas/${id}`, getToken, {
          method: 'PATCH',
          body: JSON.stringify(update),
        });
      } catch (err) {
        if (shouldQueueError(err)) {
          const queued = enqueue({ method: 'PATCH', path: `/ideas/${id}`, body: update });
          return { queuedOffline: true as const, queueId: queued.id };
        }
        throw err;
      }
    },
    onSuccess: (result, variables) => {
      if ('queuedOffline' in result) {
        qc.setQueryData(ideaKeys.detail(variables.id, accountId), (old: IdeaDetail | undefined) =>
          old ? { ...old, ...variables.update } : undefined,
        );
        patchIdeaCaches(qc, variables.id, variables.update, accountId);
        return;
      } else {
        qc.setQueryData(ideaKeys.detail(result.id, accountId), (old: IdeaDetail | undefined) =>
          old ? { ...old, ...result } : undefined,
        );
      }
      void qc.invalidateQueries({ queryKey: ideaKeys.listPrefix(accountId) });
    },
  });
}

export function useDeleteIdea() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (id: number) => {
      try {
        await apiFetch<void>(`/ideas/${id}`, getToken, { method: 'DELETE' });
      } catch (err) {
        if (shouldQueueError(err)) {
          const queued = enqueue({ method: 'DELETE', path: `/ideas/${id}` });
          return { queuedOffline: true as const, queueId: queued.id };
        }
        throw err;
      }
    },
    onSuccess: (result, id) => {
      qc.removeQueries({ queryKey: ideaKeys.detail(id, accountId) });
      if (result && typeof result === 'object' && 'queuedOffline' in result) {
        removeIdeaFromCaches(qc, id, accountId);
        return;
      }
      void qc.invalidateQueries({ queryKey: ideaKeys.listPrefix(accountId) });
      void qc.invalidateQueries({ queryKey: ideaKeys.stats(accountId) });
    },
  });
}

export function useMarkIdeaUsed() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, usedDate }: { id: number; usedDate?: string }) => {
      const body = usedDate ? { usedDate } : {};
      try {
        return await apiFetch<Idea>(`/ideas/${id}/mark-used`, getToken, {
          method: 'POST',
          body: JSON.stringify(body),
        });
      } catch (err) {
        if (shouldQueueError(err)) {
          const queued = enqueue({ method: 'POST', path: `/ideas/${id}/mark-used`, body });
          return { queuedOffline: true as const, queueId: queued.id };
        }
        throw err;
      }
    },
    onSuccess: (result, variables) => {
      if ('queuedOffline' in result) {
        const optimistic = { isUsed: true, usedDate: variables.usedDate ?? new Date().toISOString().split('T')[0] };
        qc.setQueryData(ideaKeys.detail(variables.id, accountId), (old: IdeaDetail | undefined) =>
          old ? { ...old, ...optimistic } : undefined,
        );
        patchIdeaCaches(qc, variables.id, optimistic, accountId);
        return;
      } else {
        qc.setQueryData(ideaKeys.detail(result.id, accountId), (old: IdeaDetail | undefined) =>
          old ? { ...old, ...result } : undefined,
        );
      }
      void qc.invalidateQueries({ queryKey: ideaKeys.listPrefix(accountId) });
    },
  });
}

export function useCreateBranch() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async ({ ideaId, title, insight }: { ideaId: number; title: string; insight?: string }) => {
      const body = { title, insight };
      const idempotencyKey = createIdempotencyKey();
      try {
        return await apiFetch<Idea>(`/ideas/${ideaId}/branches`, getToken, {
          method: 'POST',
          headers: { 'Idempotency-Key': idempotencyKey },
          body: JSON.stringify(body),
        });
      } catch (err) {
        if (shouldQueueError(err)) {
          const queued = enqueue({ method: 'POST', path: `/ideas/${ideaId}/branches`, body, idempotencyKey });
          return { queuedOffline: true as const, queueId: queued.id };
        }
        throw err;
      }
    },
    onSuccess: (result, vars) => {
      if (!('queuedOffline' in result)) {
        void qc.invalidateQueries({ queryKey: ideaKeys.detail(vars.ideaId, accountId) });
        void qc.invalidateQueries({ queryKey: ideaKeys.branches(vars.ideaId, accountId) });
      }
    },
  });
}
