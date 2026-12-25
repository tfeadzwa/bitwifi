ALTER TABLE wifi_packages ADD COLUMN low_stock integer NOT NULL DEFAULT 5 CHECK(low_stock >= 0),
  ADD COLUMN reyee_group text;

-- One payment attempt per checkout. Diagnostic sandbox_orders remain isolated.
CREATE TABLE orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 mode text NOT NULL CHECK(mode IN ('mock','sandbox')),
 package_id text NOT NULL REFERENCES wifi_packages(id),
 package_name text NOT NULL,
 customer_phone text NOT NULL CHECK(customer_phone ~ '^07[789][0-9]{7}$'),
 amount_cents integer NOT NULL CHECK(amount_cents>0),
 currency text NOT NULL CHECK(currency='USD'),
 token_hash text NOT NULL UNIQUE,
 idempotency_key uuid UNIQUE NOT NULL,
 state text NOT NULL CHECK(state IN ('SUBMITTING','PAYMENT_UNKNOWN','AWAITING_VERIFICATION','REVIEW_REQUIRED','PAID','FAILED','CANCELLED','REVERSED','REFUNDED')),
 provider_reference text UNIQUE,
 provider_status text,
 created_at timestamptz NOT NULL DEFAULT now(),
 reserved_until timestamptz NOT NULL DEFAULT now()+interval '15 minutes',
 next_check timestamptz,
 checks integer NOT NULL DEFAULT 0,
 paid_at timestamptz,
 UNIQUE(id,package_id)
);
CREATE INDEX orders_due ON orders(mode,next_check) WHERE next_check IS NOT NULL;
CREATE INDEX orders_recent ON orders(created_at DESC);
CREATE INDEX orders_phone ON orders(customer_phone,created_at DESC);
CREATE TABLE payment_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES orders(id),
 event text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX events_order ON payment_events(order_id,id);

CREATE TABLE voucher_batches(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 package_id text NOT NULL REFERENCES wifi_packages(id),
 label text NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(id,package_id)
);
CREATE TABLE vouchers(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 batch_id uuid NOT NULL,
 package_id text NOT NULL,
 code text NOT NULL UNIQUE CHECK(code ~ '^TEST-[A-Za-z0-9_-]{1,48}$'),
 state text NOT NULL DEFAULT 'AVAILABLE' CHECK(state IN ('AVAILABLE','RESERVED','ALLOCATED','ACTIVATED','EXPIRED','REVOKED')),
 order_id uuid UNIQUE,
 allocated_at timestamptz,
 FOREIGN KEY(batch_id,package_id) REFERENCES voucher_batches(id,package_id),
 FOREIGN KEY(order_id,package_id) REFERENCES orders(id,package_id),
 CHECK ((state='AVAILABLE' AND order_id IS NULL AND allocated_at IS NULL)
 OR (state='RESERVED' AND order_id IS NOT NULL AND allocated_at IS NULL)
 OR (state IN ('ALLOCATED','ACTIVATED') AND order_id IS NOT NULL AND allocated_at IS NOT NULL)
 OR state IN ('EXPIRED','REVOKED'))
);
CREATE INDEX stock ON vouchers(package_id,id) WHERE state='AVAILABLE';
CREATE TABLE notifications(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 order_id uuid NOT NULL REFERENCES orders(id),
 kind text NOT NULL CHECK(kind IN ('PURCHASE','RECOVERY')),
 state text NOT NULL DEFAULT 'QUEUED' CHECK(state IN ('QUEUED','SENDING','RETRY','FAILED','REVIEW','MOCK','DRY_RUN','QUEUED_FOR_SENDING','DELIVERED','SENT_AND_DELIVERY_FAILED','NOT_SENT')),
 attempts integer NOT NULL DEFAULT 0,
 due timestamptz NOT NULL DEFAULT now(),
 reference text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX original_sms ON notifications(order_id) WHERE kind='PURCHASE';
CREATE INDEX outbox ON notifications(due) WHERE state IN ('QUEUED','RETRY','SENDING');

CREATE TABLE administrators(
 username text PRIMARY KEY, password_hash text NOT NULL, role text NOT NULL CHECK(role IN ('admin','viewer'))
);
CREATE TABLE admin_sessions(
 token_hash text PRIMARY KEY, username text NOT NULL REFERENCES administrators(username),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '1 hour'
);
CREATE TABLE audit_log(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor text NOT NULL REFERENCES administrators(username), action text NOT NULL,
 subject text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
