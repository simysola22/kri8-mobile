import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import {
  MAX_PENDING_STREAM_TICKETS,
  STREAM_TICKET_TTL_MS,
  clearStreamTickets,
  consumeStreamTicket,
  issueStreamTicket,
  pendingStreamTicketCount,
} from "../src/lib/streamTickets.js";

beforeEach(() => clearStreamTickets());

test("a stream ticket works once, for the partner it was issued for", () => {
  const ticket = issueStreamTicket("user_a", 7, 1_000);
  assert.ok(ticket && ticket.length >= 40, "ticket must be long and random");
  assert.equal(consumeStreamTicket(ticket, 8, 1_000), null, "wrong partner is refused");
  assert.equal(consumeStreamTicket(ticket, 7, 1_000), null, "a refused attempt still burns the ticket");
});

test("a valid stream ticket is accepted exactly once", () => {
  const ticket = issueStreamTicket("user_a", 7, 1_000)!;
  assert.equal(consumeStreamTicket(ticket, 7, 1_000), "user_a");
  assert.equal(consumeStreamTicket(ticket, 7, 1_000), null, "replay must fail");
});

test("a stream ticket expires after 30 seconds", () => {
  const ticket = issueStreamTicket("user_a", 7, 1_000)!;
  assert.equal(consumeStreamTicket(ticket, 7, 1_000 + STREAM_TICKET_TTL_MS), null);
});

test("unknown tickets are refused", () => {
  assert.equal(consumeStreamTicket("not-a-ticket", 7), null);
});

test("each ticket is unique", () => {
  const seen = new Set(Array.from({ length: 100 }, () => issueStreamTicket("user_a", 7)));
  assert.equal(seen.size, 100);
});

test("the store refuses new tickets when full, after clearing expired ones", () => {
  for (let i = 0; i < MAX_PENDING_STREAM_TICKETS; i++) issueStreamTicket("user_a", i, 0);
  assert.equal(issueStreamTicket("user_b", 1, 0), null, "full store must refuse");
  assert.ok(issueStreamTicket("user_b", 1, STREAM_TICKET_TTL_MS), "expired entries free space");
  assert.equal(pendingStreamTicketCount(), 1);
});
