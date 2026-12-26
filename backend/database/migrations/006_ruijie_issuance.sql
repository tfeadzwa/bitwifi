-- The server still rejects live payment configuration. A live payment adapter
-- must be provisioned separately before any live order can enter this flow.
ALTER TABLE orders DROP CONSTRAINT orders_mode_check;
ALTER TABLE orders ADD CONSTRAINT orders_mode_check CHECK(mode IN ('mock','sandbox','live'));
ALTER TABLE orders ADD UNIQUE(id,mode);

CREATE TABLE ruijie_issuance(
 order_id uuid PRIMARY KEY,
 mode text NOT NULL,
 FOREIGN KEY(order_id,mode) REFERENCES orders(id,mode),
 group_id bigint NOT NULL CHECK(group_id>0),
 user_group_id bigint NOT NULL CHECK(user_group_id>0),
 profile_id text NOT NULL CHECK(length(profile_id)>0),
 minutes integer NOT NULL CHECK(minutes>0),
 state text NOT NULL DEFAULT 'WAITING' CHECK(state IN ('WAITING','QUEUED','SENDING','ISSUED','REVIEW','CANCELLED')),
 attempts integer NOT NULL DEFAULT 0,
 due timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 remote_uuid text UNIQUE,
 code text UNIQUE,
 CHECK ((state='ISSUED' AND remote_uuid IS NOT NULL AND code IS NOT NULL)
   OR (state<>'ISSUED' AND remote_uuid IS NULL AND code IS NULL)),
 CHECK (code IS NULL OR (code ~ '^[A-Za-z0-9_-]{1,48}$' AND (mode='live')=(code NOT LIKE 'TEST-%')))
);
CREATE INDEX ruijie_due ON ruijie_issuance(mode,due) WHERE state='QUEUED';

-- Only expose an assignment from the order's original fulfillment path.
CREATE VIEW fulfilled_vouchers AS
 SELECT v.order_id,v.code FROM vouchers v
 WHERE v.state='ALLOCATED' AND NOT EXISTS(SELECT FROM ruijie_issuance r WHERE r.order_id=v.order_id)
 UNION ALL
 SELECT order_id,code FROM ruijie_issuance WHERE state='ISSUED';
