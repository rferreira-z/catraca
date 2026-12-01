-- Schema completo do MVP Catraca (arquitetura §3). Contrato de dados entre as features.

CREATE TABLE users (
  id            text PRIMARY KEY,
  name          text NOT NULL,
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  role          text NOT NULL CHECK (role IN ('participant', 'organizer')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id         text PRIMARY KEY,
  user_id    text NOT NULL REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);

CREATE TABLE events (
  id           text PRIMARY KEY,
  organizer_id text NOT NULL REFERENCES users (id),
  name         text NOT NULL,
  starts_at    timestamptz NOT NULL,
  venue        text NOT NULL,
  capacity     int NOT NULL CHECK (capacity >= 1),
  price_cents  int NOT NULL CHECK (price_cents > 0),
  status       text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'cancelled')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz NULL,
  cancelled_at timestamptz NULL
);
CREATE INDEX events_organizer_id_idx ON events (organizer_id);
CREATE INDEX events_status_starts_at_idx ON events (status, starts_at);

CREATE TABLE tickets (
  id            text PRIMARY KEY,
  event_id      text NOT NULL REFERENCES events (id),
  code          text NOT NULL UNIQUE,
  status        text NOT NULL CHECK (status IN ('pending', 'confirmed', 'declined', 'cancelled', 'refunded')),
  price_cents   int NOT NULL,
  channel       text NOT NULL CHECK (channel IN ('storefront', 'partner')),
  buyer_user_id text NULL REFERENCES users (id),
  buyer_email   text NOT NULL,
  card_last4    text NOT NULL,
  checked_in_at timestamptz NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX tickets_event_id_status_idx ON tickets (event_id, status);
CREATE INDEX tickets_buyer_user_id_idx ON tickets (buyer_user_id);

CREATE TABLE payment_attempts (
  ticket_id    text PRIMARY KEY REFERENCES tickets (id),
  outcome      text NOT NULL CHECK (outcome IN ('approved', 'declined')),
  respond_at   timestamptz NOT NULL,
  processed_at timestamptz NULL
);
CREATE INDEX payment_attempts_due_idx ON payment_attempts (respond_at) WHERE processed_at IS NULL;
