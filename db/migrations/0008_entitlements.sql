ALTER TABLE plans ADD COLUMN ai_analysis_limit_monthly INTEGER NOT NULL DEFAULT 10;
ALTER TABLE plans ADD COLUMN team_member_limit INTEGER NOT NULL DEFAULT 1;
ALTER TABLE plans ADD COLUMN grace_period_days INTEGER NOT NULL DEFAULT 7;
ALTER TABLE workspace_subscriptions ADD COLUMN past_due_since INTEGER;
CREATE TABLE IF NOT EXISTS workspace_entitlement_counters (workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, metric TEXT NOT NULL, period_key TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY(workspace_id,metric,period_key));
CREATE TABLE IF NOT EXISTS workspace_entitlement_events (workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, metric TEXT NOT NULL, period_key TEXT NOT NULL, event_key TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(workspace_id,metric,period_key,event_key));
CREATE INDEX IF NOT EXISTS idx_entitlement_counters_workspace ON workspace_entitlement_counters(workspace_id,period_key);
