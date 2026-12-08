ALTER TABLE weekly_reports ADD COLUMN formula_version TEXT NOT NULL DEFAULT 'reputation-v1';
ALTER TABLE weekly_reports ADD COLUMN delivery_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE weekly_reports ADD COLUMN next_attempt_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE weekly_reports ADD COLUMN delivery_error TEXT;
CREATE INDEX IF NOT EXISTS idx_weekly_reports_delivery ON weekly_reports(delivered_at,next_attempt_at,period_end);
