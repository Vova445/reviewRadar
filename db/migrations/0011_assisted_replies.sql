ALTER TABLE reply_drafts ADD COLUMN publish_started_at INTEGER;
ALTER TABLE reply_drafts ADD COLUMN publish_error TEXT;
ALTER TABLE reply_drafts ADD COLUMN tone TEXT NOT NULL DEFAULT 'warm_professional';
CREATE TABLE IF NOT EXISTS reply_revisions (id TEXT PRIMARY KEY, draft_id TEXT NOT NULL REFERENCES reply_drafts(id) ON DELETE CASCADE, version INTEGER NOT NULL, text TEXT NOT NULL, changed_by TEXT NOT NULL REFERENCES users(id), change_type TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(draft_id,version));
CREATE TABLE IF NOT EXISTS reply_draft_events (id TEXT PRIMARY KEY, draft_id TEXT NOT NULL REFERENCES reply_drafts(id) ON DELETE CASCADE, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id), action TEXT NOT NULL, revision_id TEXT, meta TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_reply_events_draft_created ON reply_draft_events(draft_id,created_at DESC);
