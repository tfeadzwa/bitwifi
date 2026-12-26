-- Never put live vouchers into local checkout stock.
CREATE TABLE ruijie_requests (
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX ruijie_recent ON ruijie_requests(requested_at);

CREATE TABLE ruijie_snapshot (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  group_id bigint NOT NULL CHECK (group_id>0),
  synced_at timestamptz NOT NULL DEFAULT now(),
  profiles jsonb NOT NULL CHECK (jsonb_typeof(profiles)='array'),
  inventory jsonb NOT NULL CHECK (jsonb_typeof(inventory)='object')
);
