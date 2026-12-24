/**
 * Offline mutation queue.
 *
 * Backed by MMKV on native (via kv.native.ts) and localStorage on web
 * (via kv.web.ts). Metro resolves the correct implementation automatically.
 *
 * Mutations that fail because the device is offline are stored here.
 * The SyncEngine processes them in order when connectivity returns.
 */
import { createStorage } from '@/lib/kv';
import type { QueuedMutation } from '@/types';

const storage = createStorage('kri8-offline-queue');
let queueOwner: string | null = null;

function queueKey(ownerId: string | null = queueOwner): string {
  // Keep each account's pending work in its own storage namespace.
  const owner = ownerId ? encodeURIComponent(ownerId) : 'anonymous';
  return `queue:${owner}`;
}

/** Select the local queue for the currently authenticated account. */
export function setQueueOwner(userId: string | null): void {
  queueOwner = userId;
}

function readQueue(ownerId?: string): QueuedMutation[] {
  const raw = storage.getString(queueKey(ownerId ?? queueOwner));
  if (!raw) return [];
  try {
    return JSON.parse(raw) as QueuedMutation[];
  } catch {
    return [];
  }
}

function writeQueue(queue: QueuedMutation[], ownerId?: string): void {
  storage.set(queueKey(ownerId ?? queueOwner), JSON.stringify(queue));
}

// ── Public API ────────────────────────────────────────────────

/** Add a mutation to the end of the queue. */
export function enqueue(
  mutation: Omit<QueuedMutation, 'id' | 'timestamp' | 'retryCount' | 'maxRetries'>,
): QueuedMutation {
  const item: QueuedMutation = {
    ...mutation,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
    retryCount: 0,
    maxRetries: 5,
  };
  const queue = readQueue();
  queue.push(item);
  writeQueue(queue);
  return item;
}

/** Remove a successfully synced mutation by id. */
export function dequeue(id: string, ownerId?: string): void {
  const queue = readQueue(ownerId).filter((m) => m.id !== id);
  writeQueue(queue, ownerId);
}

/** Increment retry counter; retain the mutation when the retry budget is reached. */
export function incrementRetry(id: string, ownerId?: string): boolean {
  const queue = readQueue(ownerId);
  const idx = queue.findIndex((m) => m.id === id);
  if (idx === -1) return false;
  const item = queue[idx]!;
  if (item.retryCount >= item.maxRetries) {
    // Never silently delete user-created work. Keep it queued for a later
    // manual/reconnect retry; the UI can surface a paused-sync state.
    return false;
  }
  item.retryCount += 1;
  writeQueue(queue, ownerId);
  return true; // still queued
}

/** Return all queued mutations ordered by timestamp. */
export function getQueue(ownerId?: string): QueuedMutation[] {
  return readQueue(ownerId);
}

/** Return the number of pending mutations. */
export function getQueueSize(ownerId?: string): number {
  return readQueue(ownerId).length;
}

/** Clear only the active account's queue. */
export function clearQueue(ownerId?: string): void {
  storage.delete(queueKey(ownerId ?? queueOwner));
}
