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
type StoredMutation = QueuedMutation & { nextRetryAt?: number };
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

function readQueue(ownerId?: string): StoredMutation[] {
  const raw = storage.getString(queueKey(ownerId ?? queueOwner));
  if (!raw) return [];
  try {
    return JSON.parse(raw) as StoredMutation[];
  } catch {
    return [];
  }
}

function writeQueue(queue: StoredMutation[], ownerId?: string): void {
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
export function incrementRetry(id: string, ownerId?: string, reason?: string): boolean {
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
  if (reason) item.lastError = reason;
  item.nextRetryAt = Date.now() + Math.min(60_000, 1_000 * (2 ** (item.retryCount - 1)));
  writeQueue(queue, ownerId);
  return item.retryCount < item.maxRetries;
}

/** Mark a mutation as requiring explicit recovery instead of automatic replay. */
export function pauseMutation(id: string, ownerId?: string, reason?: string): void {
  const queue = readQueue(ownerId);
  const item = queue.find((mutation) => mutation.id === id);
  if (!item) return;
  item.retryCount = item.maxRetries;
  if (reason) item.lastError = reason;
  delete item.nextRetryAt;
  writeQueue(queue, ownerId);
}

/** Return retryable mutations in stable FIFO order. Paused work is not
 * automatically replayed after its retry budget is exhausted. */
export function getQueue(ownerId?: string): QueuedMutation[] {
  return readQueue(ownerId)
    .filter((mutation) => mutation.retryCount < mutation.maxRetries && (mutation.nextRetryAt ?? 0) <= Date.now())
    .sort((a, b) => a.timestamp - b.timestamp);
}

/** Return the next scheduled retry time for this account, if any. */
export function getNextRetryAt(ownerId?: string): number | undefined {
  const times = readQueue(ownerId)
    .filter((mutation) => mutation.retryCount < mutation.maxRetries && mutation.nextRetryAt !== undefined && mutation.nextRetryAt > Date.now())
    .map((mutation) => mutation.nextRetryAt as number);
  return times.length ? Math.min(...times) : undefined;
}

/** Return mutations that need user attention after exhausting retries. */
export function getPausedQueue(ownerId?: string): QueuedMutation[] {
  return readQueue(ownerId)
    .filter((mutation) => mutation.retryCount >= mutation.maxRetries)
    .sort((a, b) => a.timestamp - b.timestamp);
}

/** Remove a queued mutation only after an explicit user decision. */
export function discardQueuedMutation(id: string, ownerId?: string): boolean {
  const queue = readQueue(ownerId);
  const next = queue.filter((mutation) => mutation.id !== id);
  if (next.length === queue.length) return false;
  writeQueue(next, ownerId);
  return true;
}

/** Explicitly make a paused mutation eligible for another sync attempt. */
export function retryQueuedMutation(id: string, ownerId?: string): boolean {
  const queue = readQueue(ownerId);
  const item = queue.find((mutation) => mutation.id === id);
  if (!item) return false;
  item.retryCount = 0;
  delete item.nextRetryAt;
  delete item.lastError;
  writeQueue(queue, ownerId);
  return true;
}

/** Return all pending mutations, including paused items requiring attention. */
export function getQueueSize(ownerId?: string): number {
  return readQueue(ownerId).length;
}

/** Clear only the active account's queue. */
export function clearQueue(ownerId?: string): void {
  storage.delete(queueKey(ownerId ?? queueOwner));
}
