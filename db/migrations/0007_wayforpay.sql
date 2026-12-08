ALTER TABLE workspace_subscriptions ADD COLUMN provider TEXT;
ALTER TABLE workspace_subscriptions ADD COLUMN provider_order_reference TEXT;
ALTER TABLE workspace_subscriptions ADD COLUMN encrypted_rec_token TEXT;
ALTER TABLE workspace_subscriptions ADD COLUMN encrypted_rec_token_key_id TEXT;
CREATE TABLE IF NOT EXISTS wayforpay_orders (order_reference TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, plan_id TEXT NOT NULL REFERENCES plans(id), billing_interval TEXT NOT NULL, amount REAL NOT NULL, currency TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS wayforpay_events (id TEXT PRIMARY KEY, order_reference TEXT NOT NULL, event_fingerprint TEXT NOT NULL UNIQUE, callback_status TEXT NOT NULL, canonical_status TEXT, processing_status TEXT NOT NULL DEFAULT 'pending', received_at INTEGER NOT NULL, processed_at INTEGER, locked_until INTEGER);
CREATE INDEX IF NOT EXISTS idx_wayforpay_events_order ON wayforpay_events(order_reference,received_at DESC);
CREATE INDEX IF NOT EXISTS idx_wayforpay_orders_workspace ON wayforpay_orders(workspace_id,created_at DESC);
