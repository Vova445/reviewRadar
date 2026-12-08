ALTER TABLE plans ADD COLUMN export_row_limit INTEGER NOT NULL DEFAULT 1000;

CREATE TABLE audit_events_new (
  id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK(type IN ('login','logout','connect','disconnect','delete','role_change','export')),
  meta TEXT NOT NULL DEFAULT '{}',
  ip_hash TEXT,
  created_at INTEGER NOT NULL
);
INSERT INTO audit_events_new(id,workspace_id,user_id,type,meta,ip_hash,created_at)
SELECT id,workspace_id,user_id,type,meta,ip_hash,created_at FROM audit_events;
DROP TABLE audit_events;
ALTER TABLE audit_events_new RENAME TO audit_events;
CREATE INDEX IF NOT EXISTS idx_audit_events_workspace_created ON audit_events(workspace_id, created_at DESC);
