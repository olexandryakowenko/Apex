CREATE TABLE IF NOT EXISTS apex_web_state (
  singleton boolean PRIMARY KEY CHECK(singleton),
  since timestamptz NOT NULL DEFAULT now(),
  started timestamptz,
  finished timestamptz,
  last_success timestamptz,
  state text NOT NULL DEFAULT 'idle',
  code text,
  inspected boolean NOT NULL DEFAULT false
);
INSERT INTO apex_web_state(singleton) VALUES(true) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS apex_web_visits (
  day date NOT NULL,
  visitor varchar(64) NOT NULL,
  views integer NOT NULL DEFAULT 1 CHECK(views>0),
  PRIMARY KEY(day,visitor)
);
CREATE TABLE IF NOT EXISTS apex_web_leads (
  ref varchar(20) PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  visitor varchar(64),
  inquiry_id bigint UNIQUE,
  checked_at timestamptz
);
CREATE INDEX IF NOT EXISTS apex_web_lead_dates ON apex_web_leads(created_at);
CREATE TABLE IF NOT EXISTS apex_web_orders (
  ref varchar(20) NOT NULL REFERENCES apex_web_leads(ref),
  order_id bigint NOT NULL,
  state text NOT NULL CHECK(state IN ('open','closed','cancelled','unknown')),
  revenue bigint,
  profit bigint,
  net_profit bigint,
  PRIMARY KEY(ref,order_id)
);
CREATE INDEX IF NOT EXISTS apex_web_order_ids ON apex_web_orders(order_id);
