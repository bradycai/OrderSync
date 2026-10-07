-- OrderSync initial schema.
-- Rows are relational where we filter, sort, or aggregate; genuinely nested
-- structures (order lines, action payloads) stay JSONB.

CREATE EXTENSION IF NOT EXISTS citext;

-- ── People ────────────────────────────────────────────────────────────────
-- One shared workspace: every member sees the same orders. Roles decide what
-- they may change, not what they may see.
CREATE TYPE user_role AS ENUM ('owner', 'admin', 'staff');

CREATE TABLE users (
  id            uuid PRIMARY KEY,
  email         citext NOT NULL UNIQUE,
  name          text NOT NULL,
  password_hash text NOT NULL,
  role          user_role NOT NULL DEFAULT 'staff',
  disabled_at   timestamptz,
  last_seen_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  id         uuid PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE INDEX sessions_expiry ON sessions(expires_at);

-- Per-person UI choices. Never affects shared data.
CREATE TABLE user_preferences (
  user_id         uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme           text NOT NULL DEFAULT 'system',
  density         text NOT NULL DEFAULT 'comfortable',
  default_channel text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- ── Catalog and orders ────────────────────────────────────────────────────
CREATE TABLE products (
  sku            text PRIMARY KEY,
  title          text NOT NULL,
  color          text NOT NULL,
  size           text NOT NULL,
  starting_stock integer NOT NULL,
  archived_at    timestamptz,
  updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE orders (
  key              text PRIMARY KEY,
  channel          text NOT NULL,
  channel_order_id text NOT NULL,
  customer_name    text NOT NULL,
  customer_email   text NOT NULL,
  placed_at        timestamptz NOT NULL,
  ship_by          timestamptz NOT NULL,
  status           text NOT NULL,
  source           text NOT NULL,
  lines            jsonb NOT NULL DEFAULT '[]'::jsonb,
  revisions        jsonb NOT NULL DEFAULT '[]'::jsonb,
  archived_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);

-- Order identity. The app derives `key` from these two, and the database
-- refuses to hold a second row for the same marketplace order regardless.
CREATE UNIQUE INDEX orders_identity ON orders(channel, upper(channel_order_id));
CREATE INDEX orders_status ON orders(status) WHERE archived_at IS NULL;
CREATE INDEX orders_channel ON orders(channel) WHERE archived_at IS NULL;
CREATE INDEX orders_placed_at ON orders(placed_at DESC);
CREATE INDEX orders_ship_by ON orders(ship_by) WHERE status = 'awaiting_shipment' AND archived_at IS NULL;
-- Only unarchived, stock-holding orders matter to the commitment query.
CREATE INDEX orders_committed ON orders USING gin (lines jsonb_path_ops)
  WHERE status = 'awaiting_shipment' AND archived_at IS NULL;
-- Backs the free-text search without a trigram extension.
CREATE INDEX orders_search ON orders
  USING gin (to_tsvector('simple', channel_order_id || ' ' || customer_name || ' ' || customer_email));

CREATE TABLE listing_maps (
  id            text PRIMARY KEY,
  channel       text NOT NULL,
  listing_title text NOT NULL,
  sku           text NOT NULL,
  confidence    real NOT NULL,
  status        text NOT NULL,
  source        text NOT NULL,
  updated_at    timestamptz NOT NULL DEFAULT now()
);
-- One decision per listing per channel, case-insensitively.
CREATE UNIQUE INDEX listing_maps_identity ON listing_maps(channel, lower(btrim(listing_title)));
CREATE INDEX listing_maps_sku ON listing_maps(sku) WHERE status = 'confirmed';

CREATE TABLE actions (
  id          text PRIMARY KEY,
  alert_id    text NOT NULL,
  action      jsonb NOT NULL,
  draft       text NOT NULL DEFAULT '',
  status      text NOT NULL,
  automation  jsonb,
  decided_at  timestamptz,
  decided_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX actions_alert ON actions(alert_id);
CREATE INDEX actions_created ON actions(created_at DESC);

-- ── Workspace settings ────────────────────────────────────────────────────
-- Single-row-per-key so a new setting needs no migration.
CREATE TABLE settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL
);

-- ── Sync ──────────────────────────────────────────────────────────────────
-- Where each channel's incremental pull left off.
CREATE TABLE sync_state (
  channel       text PRIMARY KEY,
  enabled       boolean NOT NULL DEFAULT true,
  cursor        text,
  last_run_at   timestamptz,
  last_status   text,
  last_error    text,
  consecutive_failures integer NOT NULL DEFAULT 0,
  -- Held by whichever instance is currently syncing this channel.
  locked_until  timestamptz
);

CREATE TABLE sync_runs (
  id           bigserial PRIMARY KEY,
  channel      text NOT NULL,
  trigger      text NOT NULL,
  status       text NOT NULL,
  created      integer NOT NULL DEFAULT 0,
  updated      integer NOT NULL DEFAULT 0,
  skipped      integer NOT NULL DEFAULT 0,
  error        text,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX sync_runs_recent ON sync_runs(channel, started_at DESC);

-- ── Audit ─────────────────────────────────────────────────────────────────
-- Who changed what. Admin-visible only.
CREATE TABLE audit_log (
  id         bigserial PRIMARY KEY,
  actor_id   uuid REFERENCES users(id) ON DELETE SET NULL,
  actor_email text,
  action     text NOT NULL,
  target     text,
  detail     jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_recent ON audit_log(created_at DESC);
