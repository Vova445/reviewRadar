export const REVIEW_EXPORT_COLUMNS = ["review_id","location","source","rating","review_date","author","review","reply","sentiment","sentiment_score","summary"] as const;

export function csvCell(value: unknown) {
  let text=value==null?"":String(value);
  if(/^[\t\r\n ]*[=+\-@]/.test(text))text=`'${text}`;
  return `"${text.replaceAll('"','""')}"`;
}

export function csvRow(values: readonly unknown[]) {
  return `${values.map(csvCell).join(",")}\r\n`;
}
