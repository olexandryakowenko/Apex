CREATE TABLE IF NOT EXISTS apex_site_settings (
      singleton BOOLEAN PRIMARY KEY CHECK (singleton),
      config JSONB NOT NULL, revision INTEGER NOT NULL DEFAULT 0,
      updated_at TIMESTAMPTZ
    );

CREATE TABLE IF NOT EXISTS apex_site_admins (
      login TEXT PRIMARY KEY, username TEXT NOT NULL,
      identity_id UUID UNIQUE NOT NULL, verifier TEXT NOT NULL
    );

INSERT INTO apex_site_settings (singleton,config) VALUES (true,'{
  "rates": {
    "mechanic": 1400,
    "electric": 1600,
    "engine": 1600
  },
  "phones": [
    "+380638010111"
  ],
  "email": "",
  "locality": "Святопетрівське",
  "street": "вул. В’ячеслава Чорновола, 35",
  "lat": 50.36983,
  "lng": 30.32031,
  "theme": {
    "accent": "#ff8045",
    "background": "#0b0e11",
    "surface": "#151b20",
    "text": "#f5f6f8",
    "season": "none"
  }
}'::jsonb)
      ON CONFLICT (singleton) DO NOTHING;
