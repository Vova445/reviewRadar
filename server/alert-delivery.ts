import { decryptProviderToken } from "./token-encryption";
const encoder=new TextEncoder();
async function digest(value:string){const bytes=new Uint8Array(await crypto.subtle.digest("SHA-256",encoder.encode(value)));return [...bytes].map(b=>b.toString(16).padStart(2,"0")).join("")}
function generateAccountToken(){return [...crypto.getRandomValues(new Uint8Array(32))].map(b=>b.toString(16).padStart(2,"0")).join("")}

export const ALERT_RULE_VERSION = "alerts-v1";
export function alertDeliveryKey(ruleId: string, channelId: string, eventKey: string) { return `${ruleId}:${channelId}:${eventKey}`; }
export function alertBackoffMs(attempt: number) { return Math.min(6 * 60 * 60_000, 60_000 * 2 ** Math.max(0, attempt - 1)); }

export async function queueAlertEvent(db: D1Database, event: { workspaceId: string; eventType: string; eventKey: string; title: string; message: string; occurredAt?: number }) {
  const now = event.occurredAt ?? Date.now();
  const rules = await db.prepare("SELECT id,threshold_value,period_minutes FROM alert_rules WHERE workspace_id=? AND event_type=? AND enabled=1").bind(event.workspaceId,event.eventType).all<{id:string;threshold_value:number|null;period_minutes:number}>();
  for (const rule of rules.results) {
    const channels = await db.prepare("SELECT c.id FROM alert_rule_channels rc JOIN notification_channels c ON c.id=rc.channel_id WHERE rc.rule_id=? AND c.enabled=1 AND c.verified_at IS NOT NULL").bind(rule.id).all<{id:string}>();
    for (const channel of channels.results) {
      const key=alertDeliveryKey(rule.id,channel.id,event.eventKey);
      await db.prepare("INSERT OR IGNORE INTO notification_deliveries(id,workspace_id,alert_rule_id,channel_id,event_key,status,attempts,created_at,next_attempt_at,payload_json,delivery_key) VALUES(?,?,?,?,?,'queued',0,?,?,?,?)")
        .bind(crypto.randomUUID(),event.workspaceId,rule.id,channel.id,key,now,now,JSON.stringify({title:event.title,message:event.message,ruleVersion:ALERT_RULE_VERSION}),key).run();
    }
  }
}

function quietNow(now:number, start:string|null, end:string|null, timezone:string) {
  if(!start||!end||start===end)return false;
  try { const parts=new Intl.DateTimeFormat("en-GB",{timeZone:timezone,hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now);const m=Number(parts.find(p=>p.type==="hour")?.value)*60+Number(parts.find(p=>p.type==="minute")?.value);const [sh,sm]=start.split(":").map(Number),[eh,em]=end.split(":").map(Number),s=sh*60+sm,e=eh*60+em;return s<e?m>=s&&m<e:m>=s||m<e; } catch { return false; }
}

async function sendEmail(to:string,subject:string,body:string,key:string,unsubscribeUrl:string) {
  const apiKey=process.env.RESEND_API_KEY,from=process.env.EMAIL_FROM;if(!apiKey||!from)throw new Error("EMAIL_PROVIDER_NOT_CONFIGURED");
  const escaped=body.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
  const res=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:`Bearer ${apiKey}`,"Content-Type":"application/json","Idempotency-Key":key},body:JSON.stringify({from,to,subject,html:`<p>${escaped}</p><p><a href="${unsubscribeUrl}">Unsubscribe</a></p>`,text:`${body}\n\nUnsubscribe: ${unsubscribeUrl}`,headers:{"List-Unsubscribe":`<${unsubscribeUrl}>`}})});if(!res.ok)throw new Error(`EMAIL_PROVIDER_${res.status}`);
}

export async function deliverPendingAlerts(db:D1Database, env:{RESEND_API_KEY?:string;EMAIL_FROM?:string;TELEGRAM_BOT_TOKEN?:string;APP_BASE_URL?:string}, now=Date.now(), sender:{email?:typeof sendEmail;telegram?:typeof sendTelegram}={}) {
  const candidates=await db.prepare("SELECT d.id,d.workspace_id,d.alert_rule_id,d.channel_id,d.event_key,d.attempts,d.payload_json,c.type,c.encrypted_destination,c.encryption_key_id,COALESCE(p.timezone,wp.timezone,'Europe/Kyiv') timezone,p.quiet_start,p.quiet_end FROM notification_deliveries d JOIN notification_channels c ON c.id=d.channel_id LEFT JOIN notification_preferences p ON p.workspace_id=d.workspace_id LEFT JOIN workspace_preferences wp ON wp.workspace_id=d.workspace_id WHERE d.status IN ('queued','retry') AND d.next_attempt_at<=? AND COALESCE(d.locked_until,0)<=? AND c.enabled=1 AND c.verified_at IS NOT NULL ORDER BY d.next_attempt_at,d.created_at LIMIT 50").bind(now,now).all<any>();
  for(const row of candidates.results){const lock=await db.prepare("UPDATE notification_deliveries SET status='sending',locked_until=? WHERE id=? AND status IN ('queued','retry') AND COALESCE(locked_until,0)<=?").bind(now+120_000,row.id,now).run();if(!lock.meta.changes)continue;
    try {const timezone=row.timezone||"Europe/Kyiv";if(quietNow(now,row.quiet_start,row.quiet_end,timezone)){await db.prepare("UPDATE notification_deliveries SET status='queued',next_attempt_at=?,locked_until=NULL WHERE id=?").bind(now+15*60_000,row.id).run();continue;}
      const destination=await decryptProviderToken(row.encrypted_destination,row.encryption_key_id),payload=JSON.parse(row.payload_json||"{}");
      if(row.type==="email"){const token=generateAccountToken(),hash=await digest(token);await db.prepare("INSERT OR IGNORE INTO notification_unsubscribe_tokens(token_hash,channel_id,created_at) VALUES(?,?,?)").bind(hash,row.channel_id,now).run();const url=new URL("/api/alerts/unsubscribe",env.APP_BASE_URL||"http://localhost:4000");url.searchParams.set("token",token);await (sender.email||sendEmail)(destination,payload.title||"ReviewRadar alert",payload.message||"An alert rule was triggered.",row.event_key,url.toString());}
      else if(row.type==="telegram"){if(!env.TELEGRAM_BOT_TOKEN)throw new Error("TELEGRAM_NOT_CONFIGURED");await (sender.telegram||sendTelegram)(destination,payload.title||"ReviewRadar alert",payload.message||"An alert rule was triggered.",row.event_key,env.TELEGRAM_BOT_TOKEN);}
      await db.prepare("UPDATE notification_deliveries SET status='sent',attempts=attempts+1,sent_at=?,error=NULL,locked_until=NULL WHERE id=? AND status='sending'").bind(now,row.id).run();
    }catch(error){const attempts=Number(row.attempts)+1,status=attempts>=8?"failed":"retry",next=now+alertBackoffMs(attempts);await db.prepare("UPDATE notification_deliveries SET status=?,attempts=?,next_attempt_at=?,error=?,locked_until=NULL WHERE id=? AND status='sending'").bind(status,attempts,next,String(error).slice(0,200),row.id).run();}
  }
}

async function sendTelegram(destination:string,title:string,message:string,_key:string,token:string){const res=await fetch(`https://api.telegram.org/bot${token}/sendMessage`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({chat_id:destination,text:`${title}\n${message}`})});if(!res.ok)throw new Error(`TELEGRAM_PROVIDER_${res.status}`)}

export async function verifyTelegramStart(db:D1Database, token:string, chatId:string) { const hash=await digest(token),now=Date.now();const row=await db.prepare("SELECT id FROM notification_channels WHERE verification_hash=? AND verification_expires_at>? AND verified_at IS NULL AND type='telegram'").bind(hash,now).first<{id:string}>();if(!row)return false;const {encryptProviderToken}=await import("./token-encryption");const encrypted=await encryptProviderToken(chatId);await db.prepare("UPDATE notification_channels SET encrypted_destination=?,encryption_key_id=?,verified_at=?,verification_hash=NULL,verification_expires_at=NULL,updated_at=? WHERE id=? AND verification_hash=?").bind(encrypted.ciphertext,encrypted.keyId,now,now,row.id,hash).run();return true; }
