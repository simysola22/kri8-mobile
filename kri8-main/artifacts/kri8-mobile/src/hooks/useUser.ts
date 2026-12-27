import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@clerk/expo';
import { useEffect, useState } from 'react';
import type { User, UserUpdate } from '@/types';

const BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? 'https://kri8-obvh.onrender.com';

export class UserApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'UserApiError';
    this.status = status;
  }
}

async function fetchMe(getToken: () => Promise<string | null>): Promise<User> {
  const res = await fetch(
      `${BASE}/api/users/me`,
    {
      headers: {
        Authorization: `Bearer ${await getToken()}`,
        'Content-Type': 'application/json',
      },
    },
  );
  if (!res.ok) throw new Error(`Failed to fetch user: ${res.status}`);
  return res.json() as Promise<User>;
}

/** Current authenticated user. */
export function useCurrentUser() {
  const { getToken, isSignedIn, userId: accountId } = useAuth();

  return useQuery({
    queryKey: ['user', accountId, 'me'],
    queryFn: () => fetchMe(getToken),
    enabled: !!isSignedIn,
  });
}

/** Update the current user's profile. */
export function useUpdateUser() {
  const { getToken, userId: accountId } = useAuth();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (update: UserUpdate) => {
      const token = await getToken();
      const res = await fetch(
        `${BASE}/api/users/me`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(update),
        },
      );
      if (!res.ok) {
        let message = `Failed to update user: ${res.status}`;
        try {
          const body = await res.json() as { error?: unknown };
          if (typeof body.error === 'string' && body.error.trim()) message = body.error;
        } catch {
          // Keep the status-based message when the API returns no JSON.
        }
        throw new UserApiError(message, res.status);
      }
      return res.json() as Promise<User>;
    },
    onSuccess: (updated) => {
      qc.setQueryData(['user', accountId, 'me'], updated);
      void qc.invalidateQueries({ queryKey: ['users', accountId, 'search'] });
      void qc.invalidateQueries({ queryKey: ['social', accountId, 'user-search'] });
      void qc.invalidateQueries({ queryKey: ['profile'] });
    },
  });
}

export interface UsernameAvailability {
  available: boolean;
  username: string;
  reason?: string;
}

export function useUsernameAvailability(username: string) {
  const { getToken, userId: accountId } = useAuth();
  const [debouncedUsername, setDebouncedUsername] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedUsername(username.trim().toLowerCase()), 300);
    return () => clearTimeout(timer);
  }, [username]);

  return useQuery({
    queryKey: ['users', accountId, 'username-availability', debouncedUsername],
    enabled: debouncedUsername.length >= 3,
    queryFn: async () => {
      const token = await getToken();
      const response = await fetch(
        `${BASE}/api/users/username-availability?username=${encodeURIComponent(debouncedUsername)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
       const body = await response.json() as unknown;
      if (!response.ok) {
         const errorMessage =
           body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
             ? body.error
             : 'Could not check username availability';
        throw new UserApiError(
           errorMessage,
          response.status,
        );
      }
       return body as UsernameAvailability;
    },
    placeholderData: (previousData) =>
      previousData?.username === debouncedUsername ? previousData : undefined,
    retry: 1,
    staleTime: 15_000,
  });
}

/** Search users by name or username. */
export function useUserSearch(q: string) {
  const { getToken, userId: accountId } = useAuth();

  return useQuery({
    queryKey: ['users', accountId, 'search', q],
    queryFn: async () => {
      const token = await getToken();
      const res = await fetch(
        `${process.env.EXPO_PUBLIC_API_BASE_URL ?? 'https://kri8-obvh.onrender.com'}/api/users/search?q=${encodeURIComponent(q)}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!res.ok) throw new Error('Search failed');
      return res.json();
    },
    enabled: q.length >= 2,
  });
}
