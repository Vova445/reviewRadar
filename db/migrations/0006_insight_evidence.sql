ALTER TABLE insight_clusters ADD COLUMN evidence_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE insight_clusters ADD COLUMN confidence REAL NOT NULL DEFAULT 0;
ALTER TABLE insight_clusters ADD COLUMN rule_version TEXT NOT NULL DEFAULT 'anomaly-v1';
ALTER TABLE insight_clusters ADD COLUMN dedupe_key TEXT;
ALTER TABLE insight_clusters ADD COLUMN status TEXT NOT NULL DEFAULT 'open';
ALTER TABLE insight_clusters ADD COLUMN helpful INTEGER NOT NULL DEFAULT 0;
ALTER TABLE insight_clusters ADD COLUMN support_threshold INTEGER NOT NULL DEFAULT 3;
ALTER TABLE insight_clusters ADD COLUMN confidence_threshold REAL NOT NULL DEFAULT 0.6;
CREATE UNIQUE INDEX IF NOT EXISTS idx_insight_clusters_dedupe_key ON insight_clusters(workspace_id,dedupe_key) WHERE dedupe_key IS NOT NULL;
