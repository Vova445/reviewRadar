import { detectTopicAnomaly } from "./anomaly-detection";

const RULE_VERSION = "anomaly-v1";
const DAY = 86_400_000;
type TopicRow = { workspace_id: string; topic_id: string; label: string; current: number; previous: number; evidence_json: string };

export async function generateDailyInsights(db: D1Database, now = Date.now()) {
  const periodEnd = Math.floor(now / DAY) * DAY;
  const periodStart = periodEnd - 7 * DAY;
  const previousStart = periodStart - 7 * DAY;
  const { results } = await db.prepare(`
    SELECT r.workspace_id, t.id topic_id, t.name label,
      SUM(CASE WHEN r.review_created_at >= ? THEN 1 ELSE 0 END) current,
      SUM(CASE WHEN r.review_created_at < ? AND r.review_created_at >= ? THEN 1 ELSE 0 END) previous,
      (SELECT json_group_array(json_object('reviewId',e.review_id,'quote',e.comment,'rating',e.rating,'createdAt',e.review_created_at))
       FROM (SELECT r2.id review_id, c.comment, r2.rating, r2.review_created_at FROM review_topics rt2
         JOIN reviews r2 ON r2.id=rt2.review_id LEFT JOIN review_source_content c ON c.review_id=r2.id
         WHERE rt2.topic_id=t.id AND r2.workspace_id=r.workspace_id AND rt2.sentiment='negative'
           AND r2.review_created_at >= ? AND r2.review_created_at < ?
         ORDER BY r2.review_created_at DESC, r2.id LIMIT 3) e) evidence_json
    FROM review_topics rt JOIN topics t ON t.id=rt.topic_id JOIN reviews r ON r.id=rt.review_id
    WHERE rt.sentiment='negative' AND r.review_created_at >= ? AND r.review_created_at < ?
    GROUP BY r.workspace_id,t.id,t.name
  `).bind(periodStart, periodStart, previousStart, periodStart, periodEnd, previousStart, periodEnd).all<TopicRow>();

  let created = 0;
  for (const row of results) {
    const anomaly = detectTopicAnomaly({ topicId: row.topic_id, current: Number(row.current), previous: Number(row.previous) }, 3, 30);
    const changeMagnitude = anomaly.growthPercent === null ? 1 : Math.min(1, Math.max(0, anomaly.growthPercent) / 100);
    const support = Math.min(1, Number(row.current) / 6);
    const confidence = Math.round((support * 0.6 + changeMagnitude * 0.4) * 100) / 100;
    if (!anomaly.isInsight || confidence < 0.6) continue;
    const dedupeKey = `${row.topic_id}:${RULE_VERSION}:${Math.floor(periodEnd / (7 * DAY))}`;
    const result = await db.prepare(`INSERT OR IGNORE INTO insight_clusters
      (id,workspace_id,canonical_topic_id,label,kind,severity,current_count,previous_count,change_percent,period_start,period_end,recommended_action,generated_at,evidence_json,confidence,rule_version,dedupe_key,support_threshold,confidence_threshold)
      VALUES (?,?,?,?,'issue',?,?,?,?,?,?,NULL,?,?,?,?,?,?,?)`)
      .bind(crypto.randomUUID(), row.workspace_id, row.topic_id, row.label, confidence >= 0.8 ? "high" : "medium",
        Number(row.current), Number(row.previous), anomaly.growthPercent, periodStart, periodEnd, now,
        row.evidence_json || "[]", confidence, RULE_VERSION, dedupeKey, 3, 0.6).run();
    created += Number(result.meta.changes ?? 0);
  }
  return { scanned: results.length, created, ruleVersion: RULE_VERSION };
}
