-- Kri8 schema reconciliation draft 0001
-- Target: Neon STAGING branch only.
-- Generated from the current Drizzle schema and the read-only staging inventory.
-- DO NOT run against production. Review the production baseline and data prechecks first.
-- The migration is transactional; index creation is intentionally not CONCURRENTLY.

BEGIN;

-- Fail closed if existing rows violate constraints that will be introduced.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.users
    WHERE username IS NOT NULL
    GROUP BY lower(username) HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Preflight failed: duplicate usernames ignoring case';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.friendships
    WHERE requester_id = addressee_id
  ) THEN
    RAISE EXCEPTION 'Preflight failed: self-friendship rows exist';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.friendships
    WHERE status NOT IN ('pending', 'accepted', 'rejected')
  ) THEN
    RAISE EXCEPTION 'Preflight failed: unsupported friendship status exists';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.friendships
    GROUP BY LEAST(requester_id, addressee_id), GREATEST(requester_id, addressee_id)
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Preflight failed: duplicate unordered friendship pairs exist';
  END IF;
END $$;

-- Current Drizzle schema added this profile opt-in field.
ALTER TABLE public.ideas
  ADD COLUMN IF NOT EXISTS is_profile_visible boolean NOT NULL DEFAULT false;

-- New tables introduced by the current Drizzle schema.
CREATE TABLE IF NOT EXISTS public.push_tokens (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token text NOT NULL,
  platform text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.push_receipts (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  receipt_id text NOT NULL,
  token text NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_blocks (
  id serial PRIMARY KEY,
  blocker_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  blocked_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT user_blocks_no_self CHECK (blocker_id <> blocked_id)
);

CREATE TABLE IF NOT EXISTS public.idempotency_keys (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  scope text NOT NULL,
  key text NOT NULL,
  request_hash text NOT NULL,
  status_code integer NOT NULL,
  response jsonb NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);

-- New indexes declared in the current Drizzle schema.
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_unique
  ON public.users (lower(username));

CREATE INDEX IF NOT EXISTS idx_ideas_user_id
  ON public.ideas (user_id, id);
CREATE INDEX IF NOT EXISTS idx_ideas_profile_id
  ON public.ideas (user_id, is_profile_visible, id);
CREATE INDEX IF NOT EXISTS idx_ideas_profile_gallery
  ON public.ideas (user_id, is_profile_visible, created_at);
CREATE INDEX IF NOT EXISTS idx_ideas_user_parent_id
  ON public.ideas (user_id, parent_idea_id, id);
CREATE INDEX IF NOT EXISTS idx_ideas_user_created_date_id
  ON public.ideas (user_id, created_date, id);
CREATE INDEX IF NOT EXISTS idx_ideas_user_used_date_id
  ON public.ideas (user_id, used_date, id);
CREATE INDEX IF NOT EXISTS idx_ideas_user_custom_date_id
  ON public.ideas (user_id, custom_date, id);

CREATE UNIQUE INDEX IF NOT EXISTS friendships_pair_unique
  ON public.friendships (
    LEAST(requester_id, addressee_id),
    GREATEST(requester_id, addressee_id)
  );
CREATE INDEX IF NOT EXISTS idx_friendships_requester_id
  ON public.friendships (requester_id, id);
CREATE INDEX IF NOT EXISTS idx_friendships_addressee_id
  ON public.friendships (addressee_id, id);

CREATE INDEX IF NOT EXISTS idx_messages_conversation_latest
  ON public.messages (sender_id, receiver_id, created_at, id);
CREATE INDEX IF NOT EXISTS idx_messages_unread_conversation
  ON public.messages (receiver_id, sender_id, is_read);

CREATE UNIQUE INDEX IF NOT EXISTS push_tokens_token_unique
  ON public.push_tokens (token);
CREATE INDEX IF NOT EXISTS push_tokens_user_idx
  ON public.push_tokens (user_id);

CREATE UNIQUE INDEX IF NOT EXISTS push_receipts_receipt_unique
  ON public.push_receipts (receipt_id);
CREATE INDEX IF NOT EXISTS push_receipts_created_idx
  ON public.push_receipts (created_at);

CREATE UNIQUE INDEX IF NOT EXISTS user_blocks_pair_unique
  ON public.user_blocks (blocker_id, blocked_id);
CREATE INDEX IF NOT EXISTS user_blocks_blocked_idx
  ON public.user_blocks (blocked_id);
CREATE INDEX IF NOT EXISTS user_blocks_blocker_id_idx
  ON public.user_blocks (blocker_id, id);

CREATE UNIQUE INDEX IF NOT EXISTS idempotency_user_scope_key_unique
  ON public.idempotency_keys (user_id, scope, key);
CREATE INDEX IF NOT EXISTS idempotency_created_idx
  ON public.idempotency_keys (created_at);

-- Add current friendship integrity checks without duplicating existing named constraints.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.friendships'::regclass
      AND conname = 'friendships_no_self'
  ) THEN
    ALTER TABLE public.friendships
      ADD CONSTRAINT friendships_no_self
      CHECK (requester_id <> addressee_id) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.friendships'::regclass
      AND conname = 'friendships_valid_status'
  ) THEN
    ALTER TABLE public.friendships
      ADD CONSTRAINT friendships_valid_status
      CHECK (status IN ('pending', 'accepted', 'rejected')) NOT VALID;
  END IF;
END $$;

ALTER TABLE public.friendships
  VALIDATE CONSTRAINT friendships_no_self;
ALTER TABLE public.friendships
  VALIDATE CONSTRAINT friendships_valid_status;

COMMIT;
