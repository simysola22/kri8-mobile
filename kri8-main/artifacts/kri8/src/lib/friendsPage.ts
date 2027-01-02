import { customFetch } from "@workspace/api-client-react";
import type { FriendsList } from "@workspace/api-client-react";

const FRIENDS_PAGE_SIZE = 50;

/** Uses the shared client so the API origin and bearer token are applied. */
export function fetchFriendsPage(cursor: number): Promise<FriendsList> {
  return customFetch<FriendsList>(`/api/social/friends?limit=${FRIENDS_PAGE_SIZE}&cursor=${cursor}`);
}
