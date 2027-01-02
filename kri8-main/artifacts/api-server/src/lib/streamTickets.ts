import { randomBytes } from "node:crypto";

/**
 * Short-lived, single-use tickets for opening a message stream (SSE).
 *
 * Why this exists: EventSource cannot send an Authorization header, so the
 * browser previously put the full Clerk session token in the URL. URLs end up
 * in proxy logs, browser history and referrers. A ticket is a random value that
 * is worth nothing after 30 seconds or after one use, and it is bound to the
 * account and the conversation partner it was issued for.
 *
 * Storage is in memory, like the rate limiter and the stream registry. The API
 * must run as a single instance until a shared store is in place.
 */

export const STREAM_TICKET_TTL_MS = 30_000;
export const MAX_PENDING_STREAM_TICKETS = 10_000;

interface PendingTicket {
  clerkUserId: string;
  partnerId: number;
  expiresAt: number;
}

const pending = new Map<string, PendingTicket>();

function sweepExpired(now: number): void {
  for (const [ticket, entry] of pending) {
    if (entry.expiresAt <= now) pending.delete(ticket);
  }
}

/** Returns null when the store is full, so the caller can answer 429. */
export function issueStreamTicket(clerkUserId: string, partnerId: number, now = Date.now()): string | null {
  if (pending.size >= MAX_PENDING_STREAM_TICKETS) sweepExpired(now);
  if (pending.size >= MAX_PENDING_STREAM_TICKETS) return null;
  const ticket = randomBytes(32).toString("base64url");
  pending.set(ticket, { clerkUserId, partnerId, expiresAt: now + STREAM_TICKET_TTL_MS });
  return ticket;
}

/**
 * Consumes a ticket. It is removed whether or not it matches, so a guessed or
 * replayed value gets one attempt at most. Returns the account it belongs to.
 */
export function consumeStreamTicket(ticket: string, partnerId: number, now = Date.now()): string | null {
  const entry = pending.get(ticket);
  pending.delete(ticket);
  if (!entry || entry.expiresAt <= now || entry.partnerId !== partnerId) return null;
  return entry.clerkUserId;
}

/** Test helper: drops every pending ticket. */
export function clearStreamTickets(): void {
  pending.clear();
}

export function pendingStreamTicketCount(): number {
  return pending.size;
}
