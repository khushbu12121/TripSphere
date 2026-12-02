-- TripSphere initial schema
-- PostgreSQL is the system of record. All money values are NUMERIC(12,2) in INR.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

-- ───────────────────────── Users & auth ─────────────────────────
CREATE TYPE user_role AS ENUM ('traveler', 'property_manager', 'support_agent', 'admin');

CREATE TABLE users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         CITEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 120),
  phone         TEXT,
  role          user_role NOT NULL DEFAULT 'traveler',
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  replaced_by UUID,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_refresh_tokens_user ON refresh_tokens(user_id);

-- ───────────────────────── Properties ─────────────────────────
CREATE TABLE properties (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  manager_id          UUID NOT NULL REFERENCES users(id),
  name                TEXT NOT NULL,
  slug                TEXT NOT NULL UNIQUE,
  description         TEXT NOT NULL DEFAULT '',
  property_type       TEXT NOT NULL CHECK (property_type IN ('hotel','resort','boutique','villa','apartment','lodge','heritage')),
  city                TEXT NOT NULL,
  state               TEXT,
  country             TEXT NOT NULL,
  address             TEXT NOT NULL,
  latitude            NUMERIC(9,6),
  longitude           NUMERIC(9,6),
  star_rating         SMALLINT NOT NULL DEFAULT 3 CHECK (star_rating BETWEEN 1 AND 5),
  guest_rating        NUMERIC(2,1) NOT NULL DEFAULT 0 CHECK (guest_rating BETWEEN 0 AND 5),
  review_count        INT NOT NULL DEFAULT 0 CHECK (review_count >= 0),
  amenities           TEXT[] NOT NULL DEFAULT '{}',
  check_in_time       TIME NOT NULL DEFAULT '14:00',
  check_out_time      TIME NOT NULL DEFAULT '11:00',
  timezone            TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  free_cancel_hours   INT NOT NULL DEFAULT 48 CHECK (free_cancel_hours >= 0),
  late_cancel_fee_pct NUMERIC(5,2) NOT NULL DEFAULT 50 CHECK (late_cancel_fee_pct BETWEEN 0 AND 100),
  status              TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','pending_review')),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_properties_city ON properties (lower(city));
CREATE INDEX idx_properties_manager ON properties(manager_id);
CREATE INDEX idx_properties_status ON properties(status);

CREATE TABLE property_images (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  url         TEXT NOT NULL,
  alt_text    TEXT NOT NULL DEFAULT '',
  sort_order  INT NOT NULL DEFAULT 0
);
CREATE INDEX idx_property_images_property ON property_images(property_id, sort_order);

-- ───────────────────────── Rooms, rates, inventory ─────────────────────────
CREATE TABLE room_types (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  property_id     UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  bed_type        TEXT NOT NULL DEFAULT 'King',
  size_sqm        INT CHECK (size_sqm > 0),
  base_occupancy  SMALLINT NOT NULL DEFAULT 2 CHECK (base_occupancy >= 1),
  max_guests      SMALLINT NOT NULL CHECK (max_guests >= 1),
  base_price      NUMERIC(12,2) NOT NULL CHECK (base_price > 0),
  extra_guest_fee NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (extra_guest_fee >= 0),
  total_units     INT NOT NULL CHECK (total_units >= 0),
  amenities       TEXT[] NOT NULL DEFAULT '{}',
  image_url       TEXT,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (max_guests >= base_occupancy),
  UNIQUE (property_id, name)
);
CREATE INDEX idx_room_types_property ON room_types(property_id);

-- Rate plans: commercial packages sold on top of a room type
CREATE TABLE rate_plans (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_type_id       UUID NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  name               TEXT NOT NULL,
  description        TEXT NOT NULL DEFAULT '',
  is_refundable      BOOLEAN NOT NULL DEFAULT TRUE,
  discount_pct       NUMERIC(5,2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 90),
  extra_per_night    NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (extra_per_night >= 0),
  breakfast_included BOOLEAN NOT NULL DEFAULT FALSE,
  min_nights         SMALLINT NOT NULL DEFAULT 1 CHECK (min_nights >= 1),
  is_active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (room_type_id, name)
);
CREATE INDEX idx_rate_plans_room_type ON rate_plans(room_type_id);

-- Seasonal rates: date-ranged price multipliers per room type
CREATE TABLE seasonal_rates (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_type_id UUID NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  start_date   DATE NOT NULL,
  end_date     DATE NOT NULL,
  multiplier   NUMERIC(5,3) NOT NULL CHECK (multiplier > 0 AND multiplier <= 5),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX idx_seasonal_rates_room ON seasonal_rates(room_type_id, start_date, end_date);

-- Date-based inventory: one row per room type per night.
-- The CHECK constraint is the last line of defence against overbooking.
CREATE TABLE room_inventory (
  room_type_id   UUID NOT NULL REFERENCES room_types(id) ON DELETE CASCADE,
  stay_date      DATE NOT NULL,
  total_units    INT NOT NULL CHECK (total_units >= 0),
  booked_units   INT NOT NULL DEFAULT 0 CHECK (booked_units >= 0),
  held_units     INT NOT NULL DEFAULT 0 CHECK (held_units >= 0),
  stop_sell      BOOLEAN NOT NULL DEFAULT FALSE,
  price_override NUMERIC(12,2) CHECK (price_override > 0),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (room_type_id, stay_date),
  CONSTRAINT inventory_no_overbooking CHECK (booked_units + held_units <= total_units)
);
CREATE INDEX idx_room_inventory_date ON room_inventory(stay_date);

-- ───────────────────────── Holds & reservations ─────────────────────────
CREATE TABLE inventory_holds (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id),
  room_type_id    UUID NOT NULL REFERENCES room_types(id),
  rate_plan_id    UUID NOT NULL REFERENCES rate_plans(id),
  check_in        DATE NOT NULL,
  check_out       DATE NOT NULL,
  units           INT NOT NULL DEFAULT 1 CHECK (units BETWEEN 1 AND 5),
  guests          INT NOT NULL CHECK (guests >= 1),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','converted','released','expired')),
  quote           JSONB NOT NULL,
  idempotency_key TEXT,
  expires_at      TIMESTAMPTZ NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  released_at     TIMESTAMPTZ,
  CHECK (check_out > check_in),
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX idx_holds_active_expiry ON inventory_holds(expires_at) WHERE status = 'active';
CREATE INDEX idx_holds_user ON inventory_holds(user_id);

CREATE TYPE reservation_status AS ENUM
  ('pending_payment','confirmed','payment_failed','expired','cancelled','checked_in','completed','no_show');

CREATE TABLE reservations (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reference        TEXT NOT NULL UNIQUE,
  user_id          UUID NOT NULL REFERENCES users(id),
  property_id      UUID NOT NULL REFERENCES properties(id),
  room_type_id     UUID NOT NULL REFERENCES room_types(id),
  rate_plan_id     UUID NOT NULL REFERENCES rate_plans(id),
  hold_id          UUID UNIQUE REFERENCES inventory_holds(id),
  check_in         DATE NOT NULL,
  check_out        DATE NOT NULL,
  nights           INT GENERATED ALWAYS AS (check_out - check_in) STORED,
  guests_count     INT NOT NULL CHECK (guests_count >= 1),
  units            INT NOT NULL DEFAULT 1 CHECK (units >= 1),
  status           reservation_status NOT NULL DEFAULT 'pending_payment',
  currency         CHAR(3) NOT NULL DEFAULT 'INR',
  subtotal         NUMERIC(12,2) NOT NULL CHECK (subtotal >= 0),
  discount_total   NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
  tax_total        NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
  total_amount     NUMERIC(12,2) NOT NULL CHECK (total_amount >= 0),
  price_breakdown  JSONB NOT NULL,
  is_refundable    BOOLEAN NOT NULL DEFAULT TRUE,
  special_requests TEXT,
  inventory_applied BOOLEAN NOT NULL DEFAULT FALSE, -- true while booked_units are counted for this reservation
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_at     TIMESTAMPTZ,
  cancelled_at     TIMESTAMPTZ,
  CHECK (check_out > check_in)
);
CREATE INDEX idx_reservations_user ON reservations(user_id, created_at DESC);
CREATE INDEX idx_reservations_property ON reservations(property_id, check_in);
CREATE INDEX idx_reservations_status ON reservations(status);
CREATE INDEX idx_reservations_room_dates ON reservations(room_type_id, check_in, check_out);

CREATE TABLE guests (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id UUID NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  first_name     TEXT NOT NULL,
  last_name      TEXT NOT NULL,
  email          TEXT,
  phone          TEXT,
  is_primary     BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX idx_guests_reservation ON guests(reservation_id);
CREATE UNIQUE INDEX uq_guests_primary ON guests(reservation_id) WHERE is_primary;

-- ───────────────────────── Payments, cancellations, refunds ─────────────────────────
CREATE TABLE payment_transactions (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id  UUID NOT NULL REFERENCES reservations(id),
  provider        TEXT NOT NULL DEFAULT 'mockpay_sandbox',
  provider_ref    TEXT UNIQUE,
  amount          NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  currency        CHAR(3) NOT NULL DEFAULT 'INR',
  status          TEXT NOT NULL CHECK (status IN ('initiated','succeeded','failed','refunded','partially_refunded')),
  card_last4      CHAR(4),
  card_brand      TEXT,
  failure_code    TEXT,
  failure_message TEXT,
  idempotency_key TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (reservation_id, idempotency_key)
);
CREATE INDEX idx_payments_reservation ON payment_transactions(reservation_id);
-- Duplicate successful charges are detected in the application and auto-refunded (reason 'duplicate_charge')
CREATE INDEX idx_payments_status ON payment_transactions(status);

-- Webhook/event de-duplication store
CREATE TABLE payment_events (
  provider_event_id TEXT PRIMARY KEY,
  event_type        TEXT NOT NULL,
  provider_ref      TEXT,
  payload           JSONB NOT NULL,
  processed_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE cancellations (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id UUID NOT NULL UNIQUE REFERENCES reservations(id),
  requested_by   UUID NOT NULL REFERENCES users(id),
  processed_by   UUID REFERENCES users(id),
  reason         TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL CHECK (status IN ('requested','approved','rejected')),
  fee_amount     NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
  refund_amount  NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (refund_amount >= 0),
  resolution_note TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at   TIMESTAMPTZ
);
CREATE INDEX idx_cancellations_status ON cancellations(status);

CREATE TABLE refunds (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  reservation_id  UUID NOT NULL REFERENCES reservations(id),
  payment_id      UUID NOT NULL REFERENCES payment_transactions(id),
  cancellation_id UUID REFERENCES cancellations(id),
  amount          NUMERIC(12,2) NOT NULL CHECK (amount > 0),
  status          TEXT NOT NULL CHECK (status IN ('pending','processing','completed','failed')),
  reason          TEXT NOT NULL DEFAULT 'cancellation',
  provider_ref    TEXT,
  failure_message TEXT,
  processed_by    UUID REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_refunds_status ON refunds(status);
-- One refund per payment per reason prevents double refunds on retried cancellations
CREATE UNIQUE INDEX uq_refund_payment_reason ON refunds(payment_id, reason);

-- ───────────────────────── Itineraries & notifications ─────────────────────────
CREATE TABLE itineraries (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  start_date DATE,
  end_date   DATE,
  notes      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_itineraries_user ON itineraries(user_id);

CREATE TABLE itinerary_items (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  itinerary_id   UUID NOT NULL REFERENCES itineraries(id) ON DELETE CASCADE,
  reservation_id UUID REFERENCES reservations(id) ON DELETE CASCADE,
  item_type      TEXT NOT NULL CHECK (item_type IN ('stay','check_in','check_out','activity','transport','dining','note')),
  title          TEXT NOT NULL,
  starts_at      TIMESTAMPTZ NOT NULL,
  location       TEXT,
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_itinerary_items ON itinerary_items(itinerary_id, starts_at);

CREATE TABLE notifications (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  message    TEXT NOT NULL,
  link       TEXT,
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_notifications_user ON notifications(user_id, created_at DESC);

-- Outbox for e-mails, drained by the worker through the mock mail adapter
CREATE TABLE email_outbox (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  to_email    TEXT NOT NULL,
  subject     TEXT NOT NULL,
  body        TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed')),
  attempts    INT NOT NULL DEFAULT 0,
  last_error  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ
);
CREATE INDEX idx_email_outbox_pending ON email_outbox(created_at) WHERE status = 'pending';

-- Background job runs (hold expiry, provider sync) incl. failures for controlled recovery
CREATE TABLE job_runs (
  id          BIGSERIAL PRIMARY KEY,
  job_name    TEXT NOT NULL,
  status      TEXT NOT NULL CHECK (status IN ('succeeded','failed')),
  details     JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_job_runs ON job_runs(job_name, created_at DESC);

CREATE TABLE audit_logs (
  id          BIGSERIAL PRIMARY KEY,
  actor_id    UUID REFERENCES users(id),
  action      TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id   TEXT,
  metadata    JSONB NOT NULL DEFAULT '{}',
  request_id  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id);
CREATE INDEX idx_audit_created ON audit_logs(created_at DESC);
