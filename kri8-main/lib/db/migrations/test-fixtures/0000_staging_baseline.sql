-- Disposable PostgreSQL fixture representing the read-only Neon staging
-- schema inventory captured on 2026-12-28. Contains no production data.
CREATE TABLE public.users (
  id serial PRIMARY KEY,
  clerk_user_id text NOT NULL CONSTRAINT users_clerk_user_id_unique UNIQUE,
  email text NOT NULL,
  name text,
  username text CONSTRAINT users_username_unique UNIQUE,
  bio text,
  avatar_url text,
  is_public boolean NOT NULL DEFAULT false,
  theme_preference text NOT NULL DEFAULT 'midnight',
  created_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE public.ideas (
  id serial PRIMARY KEY,
  user_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  insight text,
  origin text,
  notes text,
  video_editing_notes text,
  created_date date NOT NULL,
  used_date date,
  custom_date date,
  is_used boolean NOT NULL DEFAULT false,
  parent_idea_id integer REFERENCES public.ideas(id) ON DELETE CASCADE,
  branch_count integer NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE public.friendships (
  id serial PRIMARY KEY,
  requester_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  addressee_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending',
  created_at timestamp NOT NULL DEFAULT now(),
  updated_at timestamp NOT NULL DEFAULT now()
);
CREATE TABLE public.messages (
  id serial PRIMARY KEY,
  sender_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  receiver_id integer NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  content text NOT NULL,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamp NOT NULL DEFAULT now()
);

CREATE INDEX idx_ideas_user_created ON public.ideas (user_id, created_at);
CREATE INDEX idx_ideas_user_used ON public.ideas (user_id, is_used);
CREATE INDEX idx_ideas_parent ON public.ideas (parent_idea_id);
CREATE INDEX idx_ideas_custom_date ON public.ideas (user_id, custom_date);
CREATE INDEX idx_ideas_used_date ON public.ideas (user_id, used_date);
CREATE INDEX idx_ideas_automark ON public.ideas (user_id, is_used, custom_date);
CREATE UNIQUE INDEX unique_friendship ON public.friendships (requester_id, addressee_id);
CREATE INDEX idx_friendships_addressee_status ON public.friendships (addressee_id, status);
CREATE INDEX idx_friendships_requester ON public.friendships (requester_id);
CREATE INDEX idx_messages_conversation ON public.messages (sender_id, receiver_id, created_at);
CREATE INDEX idx_messages_unread ON public.messages (receiver_id, is_read);
CREATE INDEX idx_messages_receiver ON public.messages (receiver_id, created_at);
CREATE INDEX idx_messages_sender ON public.messages (sender_id, created_at);


-- Synthetic rows prove that migration DDL preserves representative baseline
-- data and that the new visibility column receives its safe default.
INSERT INTO public.users
  (id, clerk_user_id, email, name, username, bio, is_public, theme_preference, created_at)
VALUES
  (1, 'fixture-clerk-user-1', 'creator-one@example.invalid', 'Fixture Creator One', 'fixtureone', 'Synthetic user one', true, 'midnight', '2026-01-01 00:00:00'),
  (2, 'fixture-clerk-user-2', 'creator-two@example.invalid', 'Fixture Creator Two', 'fixturetwo', 'Synthetic user two', false, 'midnight', '2026-01-02 00:00:00');

INSERT INTO public.ideas
  (id, user_id, title, insight, origin, created_date, parent_idea_id, branch_count, created_at, updated_at)
VALUES
  (1, 1, 'Fixture root idea', 'Synthetic insight', 'fixture', '2026-01-01', NULL, 1, '2026-01-01 00:00:00', '2026-01-01 00:00:00'),
  (2, 1, 'Fixture child idea', 'Synthetic branch', 'fixture', '2026-01-02', 1, 0, '2026-01-02 00:00:00', '2026-01-02 00:00:00'),
  (3, 2, 'Second creator idea', 'Synthetic insight', 'fixture', '2026-01-03', NULL, 0, '2026-01-03 00:00:00', '2026-01-03 00:00:00');

INSERT INTO public.friendships
  (id, requester_id, addressee_id, status, created_at, updated_at)
VALUES
  (1, 1, 2, 'accepted', '2026-01-04 00:00:00', '2026-01-04 00:00:00');

INSERT INTO public.messages
  (id, sender_id, receiver_id, content, is_read, created_at)
VALUES
  (1, 1, 2, 'Synthetic migration fixture message', false, '2026-01-05 00:00:00');

SELECT setval(pg_get_serial_sequence('public.users', 'id')::regclass, (SELECT MAX(id) FROM public.users), true);
SELECT setval(pg_get_serial_sequence('public.ideas', 'id')::regclass, (SELECT MAX(id) FROM public.ideas), true);
SELECT setval(pg_get_serial_sequence('public.friendships', 'id')::regclass, (SELECT MAX(id) FROM public.friendships), true);
SELECT setval(pg_get_serial_sequence('public.messages', 'id')::regclass, (SELECT MAX(id) FROM public.messages), true);
