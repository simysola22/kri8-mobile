import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@clerk/expo';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Conversation, FriendsList, FriendRequest, Message, UserPublic } from '@/types';

const BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'https://kri8-obvh.onrender.com';

async function apiFetch<T>(
  path: string,
  getToken: () => Promise<string | null>,
  options?: RequestInit,
): Promise<T> {
  const token = await getToken();
  if (!token) throw new Error('Authentication required');
  const res = await fetch(`${BASE}/api${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(options?.headers as Record<string, string> | undefined),
    },
  });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  if (!res.ok) {
    const message =
      body &&
      typeof body === 'object' &&
      'error' in body &&
      typeof body.error === 'string'
        ? body.error
        : `API error ${res.status}`;
    throw new Error(message);
  }

  return body as T;
}

async function apiFetchPage<T>(
  path: string,
  getToken: () => Promise<string | null>,
): Promise<{ data: T; nextCursor: string | null }> {
  const token = await getToken();
  if (!token) throw new Error('Authentication required');
  const res = await fetch(`${BASE}/api${path}`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  });
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!res.ok) {
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error : `API error ${res.status}`;
    throw new Error(message);
  }
  const headerCursor = res.headers.get('X-Next-Cursor');
  const bodyCursor = body && typeof body === 'object' && 'nextCursor' in body
    ? (body as { nextCursor?: unknown }).nextCursor : null;
  const nextCursor = typeof headerCursor === 'string' && headerCursor.length > 0
    ? headerCursor
    : typeof bodyCursor === 'number' || typeof bodyCursor === 'string' ? String(bodyCursor) : null;
  return { data: body as T, nextCursor };
}

function extractArray<T>(value: unknown, key: string): T[] {
  if (Array.isArray(value)) return value as T[];
  if (!value || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  if (Array.isArray(record[key])) return record[key] as T[];
  if (Array.isArray(record.data)) return record.data as T[];
  if (Array.isArray(record.items)) return record.items as T[];
  return [];
}

// ── Query keys ────────────────────────────────────────────────
export const socialKeys = {
  friends: (accountId?: string) => ['social', accountId, 'friends'] as const,
  conversations: (accountId?: string) => ['social', accountId, 'conversations'] as const,
  messages: (accountId: string | undefined, userId: number) => ['social', accountId, 'messages', userId] as const,
};

// ── Hooks ─────────────────────────────────────────────────────

export function useFriends() {
  const { getToken, userId: accountId } = useAuth();
  const query = useInfiniteQuery({
    queryKey: ['social', accountId, 'friends'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => apiFetchPage<FriendsList & { nextCursor?: number | null }>(
      `/social/friends?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`, getToken,
    ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
  const pages = query.data?.pages.map((page) => page.data) ?? [];
  const data: FriendsList = {
    friends: pages.flatMap((page) => page.friends ?? []),
    pendingReceived: pages.flatMap((page) => page.pendingReceived ?? []),
    pendingSent: pages.flatMap((page) => page.pendingSent ?? []),
  };
  return { ...query, data };
}

export function useSearchUsers(query: string) {
  const { getToken, userId: accountId } = useAuth();
  const [debouncedQuery, setDebouncedQuery] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);

  const normalized = debouncedQuery;
  return useQuery({
    queryKey: ['social', accountId, 'user-search', normalized],
    enabled: normalized.length >= 2,
    queryFn: async () => {
      const response = await apiFetch<unknown>(
        `/users/search?q=${encodeURIComponent(normalized)}`,
        getToken,
      );
      return extractArray<UserPublic>(response, 'users');
    },
  });
}

export function useSendFriendRequest() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (userId: number) =>
      apiFetch<FriendRequest>(`/social/friends/${userId}`, getToken, {
        method: 'POST',
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['social', accountId] });
      void qc.invalidateQueries({ queryKey: ['social', accountId, 'user-search'] });
    },
  });
}

export function useRemoveFriend() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (userId: number) =>
      apiFetch<void>(`/social/friends/${userId}`, getToken, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['social', accountId] });
    },
  });
}

export function useBlockedUsers() {
  const { getToken, userId: accountId } = useAuth();
  const query = useInfiniteQuery({
    queryKey: ['social', accountId, 'blocked'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => apiFetchPage<UserPublic[]>(
      `/social/blocks?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`, getToken,
    ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
  return { ...query, data: query.data?.pages.flatMap((page) => page.data) ?? [] };
}

export function useBlockUser() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (userId: number) =>
      apiFetch<void>(`/social/blocks/${userId}`, getToken, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['social', accountId] });
    },
  });
}

export function useUnblockUser() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: (userId: number) =>
      apiFetch<void>(`/social/blocks/${userId}`, getToken, { method: 'DELETE' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['social', accountId] });
    },
  });
}

export function useRespondToFriendRequest() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({
      requestId,
      status,
    }: {
      requestId: number;
      status: 'accepted' | 'rejected';
    }) =>
      apiFetch<FriendRequest>(
        `/social/friends/${requestId}/respond`,
        getToken,
        { method: 'PATCH', body: JSON.stringify({ status }) },
      ),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['social', accountId, 'friends'] });
    },
  });
}

export function useMessages(userId: number) {
  const { getToken, userId: accountId } = useAuth();
  const [olderMessages, setOlderMessages] = useState<Message[]>([]);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [hasLoadedOlderPage, setHasLoadedOlderPage] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [loadOlderError, setLoadOlderError] = useState<string | null>(null);
  // A page request can outlive a sign-out/account switch. Give each identity
  // generation its own epoch so an old response cannot repopulate the new
  // account's local message state.
  const requestIdentityRef = useRef({ accountId, userId, generation: 0 });
  if (
    requestIdentityRef.current.accountId !== accountId ||
    requestIdentityRef.current.userId !== userId
  ) {
    requestIdentityRef.current = {
      accountId,
      userId,
      generation: requestIdentityRef.current.generation + 1,
    };
  }

  const query = useQuery({
    queryKey: ['social', accountId, 'messages', userId],
    queryFn: () =>
      apiFetch<Message[]>(`/social/messages/${userId}?limit=50`, getToken),
    // Poll only the newest page; older pages stay local and are not repeatedly
    // downloaded every 15 seconds.
    refetchInterval: 15000,
    refetchIntervalInBackground: false,
  });

  useLayoutEffect(() => {
    // Clear account-scoped history before paint so a newly signed-in account
    // never briefly sees the previous account's locally paginated messages.
    setOlderMessages([]);
    setHasOlderMessages(false);
    setHasLoadedOlderPage(false);
    setIsLoadingOlder(false);
    setLoadOlderError(null);
  }, [userId, accountId]);

  useEffect(() => {
    if (query.data && !hasLoadedOlderPage) {
      setHasOlderMessages(query.data.length === 50);
    }
  }, [query.data, hasLoadedOlderPage]);

  const loadOlder = useCallback(async () => {
    if (isLoadingOlder || !hasOlderMessages) return;
    const beforeId = olderMessages[0]?.id ?? query.data?.[0]?.id;
    if (!beforeId) {
      setHasOlderMessages(false);
      return;
    }

    setIsLoadingOlder(true);
    setLoadOlderError(null);
    const requestGeneration = requestIdentityRef.current.generation;
    try {
      const page = await apiFetch<Message[]>(
        `/social/messages/${userId}?limit=50&before=${beforeId}`,
        getToken,
      );
      if (requestIdentityRef.current.generation !== requestGeneration) return;
      setOlderMessages((current) => {
        const byId = new Map<number, Message>();
        for (const message of [...page, ...current]) byId.set(message.id, message);
        return [...byId.values()].sort((a, b) => a.id - b.id);
      });
      setHasLoadedOlderPage(true);
      setHasOlderMessages(page.length === 50);
    } catch (error) {
      if (requestIdentityRef.current.generation !== requestGeneration) return;
      setLoadOlderError(error instanceof Error ? error.message : 'Could not load older messages.');
    } finally {
      if (requestIdentityRef.current.generation === requestGeneration) {
        setIsLoadingOlder(false);
      }
    }
  }, [getToken, hasOlderMessages, isLoadingOlder, olderMessages, query.data, userId]);

  const messages = useMemo(() => {
    const byId = new Map<number, Message>();
    for (const message of [...olderMessages, ...(query.data ?? [])]) byId.set(message.id, message);
    return [...byId.values()].sort((a, b) => a.id - b.id);
  }, [olderMessages, query.data]);

  return {
    ...query,
    data: messages,
    loadOlder,
    hasOlderMessages,
    isLoadingOlder,
    loadOlderError,
  };
}

export function useSendMessage() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: ({ userId, content }: { userId: number; content: string }) =>
      apiFetch<Message>(`/social/messages/${userId}`, getToken, {
        method: 'POST',
        body: JSON.stringify({ content }),
      }),
    onSuccess: (_, vars) => {
      void qc.invalidateQueries({ queryKey: ['social', accountId, 'messages', vars.userId] });
      void qc.invalidateQueries({ queryKey: ['social', accountId, 'conversations'] });
    },
  });
}

export function useConversations() {
  const { getToken, userId: accountId } = useAuth();
  const query = useInfiniteQuery({
    queryKey: ['social', accountId, 'conversations'],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => apiFetchPage<Conversation[]>(
      `/social/conversations?limit=50${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`, getToken,
    ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    refetchInterval: 30000,
    refetchIntervalInBackground: false,
  });
  return { ...query, data: query.data?.pages.flatMap((page) => page.data) ?? [] };
}
