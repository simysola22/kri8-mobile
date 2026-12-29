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
CREATE INDEX IF NOT EXISTS idx_messages_conversation_id
  ON public.messages (sender_id, receiver_id, id);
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


-- Postflight: IF NOT EXISTS is name-based in PostgreSQL. Fail the transaction
-- if a pre-existing object with a required name has a different definition.
DO $$
DECLARE
  item record;
  actual_definition text;
  actual_type text;
  actual_nullable text;
  actual_default text;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('push_tokens', 'user_id'), ('push_tokens', 'token'), ('push_tokens', 'platform'),
      ('push_receipts', 'user_id'), ('push_receipts', 'receipt_id'), ('push_receipts', 'token'),
      ('user_blocks', 'blocker_id'), ('user_blocks', 'blocked_id'),
      ('idempotency_keys', 'user_id'), ('idempotency_keys', 'scope'),
      ('idempotency_keys', 'key'), ('idempotency_keys', 'request_hash'),
      ('idempotency_keys', 'status_code'), ('idempotency_keys', 'response'),
      ('ideas', 'is_profile_visible')
    ) AS required(table_name, column_name)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = item.table_name
        AND column_name = item.column_name
    ) THEN
      RAISE EXCEPTION 'Postflight failed: missing column %.%', item.table_name, item.column_name;
    END IF;
  END LOOP;

  -- Verify the actual column contract, not just the existence of names.
  -- This catches incompatible pre-existing objects hidden by IF NOT EXISTS.
  FOR item IN
    SELECT * FROM (VALUES
      ('ideas', 'is_profile_visible', 'boolean', 'NO', 'false'),
      ('push_tokens', 'id', 'integer', 'NO', 'serial'),
      ('push_tokens', 'user_id', 'integer', 'NO', 'none'),
      ('push_tokens', 'token', 'text', 'NO', 'none'),
      ('push_tokens', 'platform', 'text', 'NO', 'none'),
      ('push_tokens', 'created_at', 'timestamp without time zone', 'NO', 'now'),
      ('push_tokens', 'updated_at', 'timestamp without time zone', 'NO', 'now'),
      ('push_receipts', 'id', 'integer', 'NO', 'serial'),
      ('push_receipts', 'user_id', 'integer', 'NO', 'none'),
      ('push_receipts', 'receipt_id', 'text', 'NO', 'none'),
      ('push_receipts', 'token', 'text', 'NO', 'none'),
      ('push_receipts', 'created_at', 'timestamp without time zone', 'NO', 'now'),
      ('user_blocks', 'id', 'integer', 'NO', 'serial'),
      ('user_blocks', 'blocker_id', 'integer', 'NO', 'none'),
      ('user_blocks', 'blocked_id', 'integer', 'NO', 'none'),
      ('user_blocks', 'created_at', 'timestamp without time zone', 'NO', 'now'),
      ('idempotency_keys', 'id', 'integer', 'NO', 'serial'),
      ('idempotency_keys', 'user_id', 'integer', 'NO', 'none'),
      ('idempotency_keys', 'scope', 'text', 'NO', 'none'),
      ('idempotency_keys', 'key', 'text', 'NO', 'none'),
      ('idempotency_keys', 'request_hash', 'text', 'NO', 'none'),
      ('idempotency_keys', 'status_code', 'integer', 'NO', 'none'),
      ('idempotency_keys', 'response', 'jsonb', 'NO', 'none'),
      ('idempotency_keys', 'created_at', 'timestamp without time zone', 'NO', 'now')
    ) AS required(table_name, column_name, expected_type, expected_nullable, expected_default)
  LOOP
    SELECT data_type, is_nullable, column_default
      INTO actual_type, actual_nullable, actual_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = item.table_name
      AND column_name = item.column_name;

    IF actual_type IS DISTINCT FROM item.expected_type
       OR actual_nullable IS DISTINCT FROM item.expected_nullable THEN
      RAISE EXCEPTION 'Postflight failed: column %.% has type/nullability %/%; expected %/%',
        item.table_name, item.column_name, actual_type, actual_nullable,
        item.expected_type, item.expected_nullable;
    END IF;

    IF (item.expected_default = 'serial' AND
        (actual_default IS NULL OR actual_default NOT LIKE 'nextval(%'))
       OR (item.expected_default = 'now' AND lower(coalesce(actual_default, '')) <> 'now()')
       OR (item.expected_default = 'false' AND lower(coalesce(actual_default, '')) NOT IN ('false', 'false::boolean'))
       OR (item.expected_default = 'none' AND actual_default IS NOT NULL) THEN
      RAISE EXCEPTION 'Postflight failed: column %.% has unexpected default %',
        item.table_name, item.column_name, actual_default;
    END IF;
  END LOOP;

  -- Every new table must retain its expected primary key and owner foreign keys.
  FOR item IN
    SELECT unnest(ARRAY['push_tokens', 'push_receipts', 'user_blocks', 'idempotency_keys']) AS table_name
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = to_regclass('public.' || item.table_name)
        AND contype = 'p'
        AND pg_get_constraintdef(oid) = 'PRIMARY KEY (id)'
    ) THEN
      RAISE EXCEPTION 'Postflight failed: primary key on %.id is missing or incorrect', item.table_name;
    END IF;
  END LOOP;

  FOR item IN
    SELECT * FROM (VALUES
      ('push_tokens', 'user_id'),
      ('push_receipts', 'user_id'),
      ('user_blocks', 'blocker_id'),
      ('user_blocks', 'blocked_id'),
      ('idempotency_keys', 'user_id')
    ) AS required(table_name, column_name)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conrelid = to_regclass('public.' || item.table_name)
        AND contype = 'f'
        AND convalidated
        AND position(
          lower(format('FOREIGN KEY (%s) REFERENCES users(id) ON DELETE CASCADE', item.column_name))
          IN lower(pg_get_constraintdef(oid))
        ) > 0
    ) THEN
      RAISE EXCEPTION 'Postflight failed: cascading users(id) foreign key on %.% is missing or incorrect',
        item.table_name, item.column_name;
    END IF;
  END LOOP;

  FOR item IN
    SELECT * FROM (VALUES
      ('users_username_lower_unique', 'lower(username)'),
      ('idx_ideas_user_id', '(user_id, id)'),
      ('idx_ideas_profile_id', '(user_id, is_profile_visible, id)'),
      ('idx_ideas_profile_gallery', '(user_id, is_profile_visible, created_at)'),
      ('idx_ideas_user_parent_id', '(user_id, parent_idea_id, id)'),
      ('idx_ideas_user_created_date_id', '(user_id, created_date, id)'),
      ('idx_ideas_user_used_date_id', '(user_id, used_date, id)'),
      ('idx_ideas_user_custom_date_id', '(user_id, custom_date, id)'),
      ('friendships_pair_unique', 'least(requester_id, addressee_id), greatest(requester_id, addressee_id)'),
      ('idx_friendships_requester_id', '(requester_id, id)'),
      ('idx_friendships_addressee_id', '(addressee_id, id)'),
      ('idx_messages_conversation_latest', '(sender_id, receiver_id, created_at, id)'),
      ('idx_messages_conversation_id', '(sender_id, receiver_id, id)'),
      ('idx_messages_unread_conversation', '(receiver_id, sender_id, is_read)'),
      ('push_tokens_token_unique', '(token)'), ('push_tokens_user_idx', '(user_id)'),
      ('push_receipts_receipt_unique', '(receipt_id)'), ('push_receipts_created_idx', '(created_at)'),
      ('user_blocks_pair_unique', '(blocker_id, blocked_id)'),
      ('user_blocks_blocked_idx', '(blocked_id)'), ('user_blocks_blocker_id_idx', '(blocker_id, id)'),
      ('idempotency_user_scope_key_unique', '(user_id, scope, key)'),
      ('idempotency_created_idx', '(created_at)')
    ) AS required(index_name, expected_fragment)
  LOOP
    SELECT lower(pg_get_indexdef(indexrelid))
      INTO actual_definition
    FROM pg_index
    WHERE indexrelid = to_regclass('public.' || item.index_name);

    IF actual_definition IS NULL
       OR position(lower(item.expected_fragment) IN actual_definition) = 0 THEN
      RAISE EXCEPTION 'Postflight failed: index % missing or has unexpected definition (expected fragment: %)',
        item.index_name, item.expected_fragment;
    END IF;
  END LOOP;

  FOR item IN
    SELECT unnest(ARRAY[
      'users_username_lower_unique', 'friendships_pair_unique',
      'push_tokens_token_unique', 'push_receipts_receipt_unique',
      'user_blocks_pair_unique', 'idempotency_user_scope_key_unique'
    ]) AS index_name
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_index
      WHERE indexrelid = to_regclass('public.' || item.index_name)
        AND indisunique AND indisvalid
    ) THEN
      RAISE EXCEPTION 'Postflight failed: unique index % is absent, invalid, or non-unique', item.index_name;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.friendships'::regclass
      AND conname = 'friendships_no_self'
      AND pg_get_constraintdef(oid) ILIKE '%requester_id <> addressee_id%'
      AND convalidated
  ) THEN
    RAISE EXCEPTION 'Postflight failed: friendships_no_self constraint missing or incorrect';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.friendships'::regclass
      AND conname = 'friendships_valid_status'
      AND position('status' IN lower(pg_get_constraintdef(oid))) > 0
      AND position('pending' IN lower(pg_get_constraintdef(oid))) > 0
      AND position('accepted' IN lower(pg_get_constraintdef(oid))) > 0
      AND position('rejected' IN lower(pg_get_constraintdef(oid))) > 0
      AND convalidated
  ) THEN
    RAISE EXCEPTION 'Postflight failed: friendships_valid_status constraint missing or incorrect';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.user_blocks'::regclass
      AND conname = 'user_blocks_no_self'
      AND pg_get_constraintdef(oid) ILIKE '%blocker_id <> blocked_id%'
      AND convalidated
  ) THEN
    RAISE EXCEPTION 'Postflight failed: user_blocks_no_self constraint missing or incorrect';
  END IF;
END $$;

COMMIT;
