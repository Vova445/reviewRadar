import { NextResponse } from "next/server";
import { readyDatabase } from "../../../../../server/d1";
import { encryptProviderToken } from "../../../../../server/token-encryption";
import { checkStatusRequest, nextSubscriptionStatus, processWayForPayCallback, verifyWayForPayStatus, wayForPayAck, type WayForPayCallback, type WayForPayConfig, type WayForPayStatus } from "../../../../../server/wayforpay";

export const dynamic = "force-dynamic";

function config(): WayForPayConfig | null {
  const merchantAccount=process.env.WAYFORPAY_MERCHANT_ACCOUNT?.trim(),merchantDomain=process.env.WAYFORPAY_MERCHANT_DOMAIN?.trim(),secret=process.env.WAYFORPAY_SECRET?.trim(),merchantPassword=process.env.WAYFORPAY_MERCHANT_PASSWORD?.trim();
  return merchantAccount&&merchantDomain&&secret&&merchantPassword?{merchantAccount,merchantDomain,secret,merchantPassword}:null;
}
function validEvent(value:unknown):value is WayForPayCallback {
  if(!value||typeof value!=="object")return false;const e=value as Record<string,unknown>;
  return typeof e.merchantAccount==="string"&&typeof e.orderReference==="string"&&typeof e.merchantSignature==="string"&&(typeof e.amount==="string"||typeof e.amount==="number")&&typeof e.currency==="string"&&typeof e.transactionStatus==="string";
}
function addPeriod(start:number,interval:string){const date=new Date(start);if(interval==="yearly"||interval==="annual")date.setUTCFullYear(date.getUTCFullYear()+1);else date.setUTCMonth(date.getUTCMonth()+1);return date.getTime()}

export async function POST(request:Request){
  const credentials=config();if(!credentials)return NextResponse.json({error:"wayforpay_not_configured"},{status:503});
  let event:unknown;try{event=await request.json()}catch{return NextResponse.json({error:"invalid_payload"},{status:400})}
  if(!validEvent(event))return NextResponse.json({error:"invalid_payload"},{status:400});
  const db=await readyDatabase();let canonical:WayForPayCallback|null=null;
  try{
    const result=await processWayForPayCallback<WayForPayCallback>({event,config:credentials,
      reserve:async(fingerprint,payload)=>{const now=Date.now();const inserted=await db.prepare("INSERT OR IGNORE INTO wayforpay_events(id,order_reference,event_fingerprint,callback_status,received_at,processing_status,locked_until) VALUES(?,?,?,?,?,'processing',?)").bind(crypto.randomUUID(),payload.orderReference,fingerprint,payload.transactionStatus,now,now+120_000).run();if(Number(inserted.meta.changes??0)===1)return"acquired";const claimed=await db.prepare("UPDATE wayforpay_events SET processing_status='processing',locked_until=? WHERE event_fingerprint=? AND (processing_status='pending' OR (processing_status='processing' AND locked_until<?))").bind(now+120_000,fingerprint,now).run();if(Number(claimed.meta.changes??0)===1)return"acquired";const row=await db.prepare("SELECT processing_status FROM wayforpay_events WHERE event_fingerprint=?").bind(fingerprint).first<{processing_status:string}>();return row?.processing_status==="processed"?"processed":"duplicate"},
      checkStatus:async(orderReference)=>{const response=await fetch("https://api.wayforpay.com/api",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(checkStatusRequest(credentials,orderReference))});if(!response.ok)throw new Error("WAYFORPAY_STATUS_UNAVAILABLE");const data=await response.json() as WayForPayCallback;if(!verifyWayForPayStatus(data,credentials))throw new Error("INVALID_WAYFORPAY_STATUS_SIGNATURE");canonical=data;return data},
      isCanonicalValid:value=>value.orderReference===event.orderReference&&value.merchantAccount===credentials.merchantAccount,
      apply:async(_callback,verified)=>{const order=await db.prepare("SELECT workspace_id,plan_id,billing_interval,amount,currency,created_at FROM wayforpay_orders WHERE order_reference=? LIMIT 1").bind(verified.orderReference).first<{workspace_id:string;plan_id:string;billing_interval:string;amount:number;currency:string;created_at:number}>();if(!order)throw new Error("UNKNOWN_WAYFORPAY_ORDER");if(String(verified.currency).toUpperCase()!==order.currency||Math.abs(Number(verified.amount)-order.amount)>0.009)throw new Error("WAYFORPAY_AMOUNT_MISMATCH");const previous=await db.prepare("SELECT status,provider_order_reference FROM workspace_subscriptions WHERE workspace_id=? LIMIT 1").bind(order.workspace_id).first<{status:string;provider_order_reference:string|null}>();const latestOrder=previous?.provider_order_reference?await db.prepare("SELECT created_at FROM wayforpay_orders WHERE order_reference=? LIMIT 1").bind(previous.provider_order_reference).first<{created_at:number}>():null;const now=Date.now();await db.prepare("UPDATE wayforpay_orders SET status=?,updated_at=? WHERE order_reference=?").bind(verified.transactionStatus,now,verified.orderReference).run();if(latestOrder&&Number(latestOrder.created_at)>Number(order.created_at))return;const previousStatus=(previous?.status??"trialing") as WayForPayStatus;const status=nextSubscriptionStatus(previousStatus,verified.transactionStatus);const approved=status==="active";const recToken=approved&&event.recToken?await encryptProviderToken(event.recToken):null;const currentPeriodEnd=approved?addPeriod(now,order.billing_interval):null;
        await db.prepare(`INSERT INTO workspace_subscriptions(id,workspace_id,plan_id,provider_subscription_id,status,billing_interval,current_period_start,current_period_end,cancel_at_period_end,created_at,updated_at,provider,provider_order_reference,encrypted_rec_token,encrypted_rec_token_key_id,past_due_since)
            VALUES(?,?,?,NULL,?,?,?, ?,0,?,?, 'wayforpay',?,?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET plan_id=excluded.plan_id,status=excluded.status,billing_interval=excluded.billing_interval,current_period_start=CASE WHEN excluded.status='active' THEN excluded.current_period_start ELSE workspace_subscriptions.current_period_start END,current_period_end=CASE WHEN excluded.status='active' THEN excluded.current_period_end ELSE workspace_subscriptions.current_period_end END,provider='wayforpay',provider_order_reference=excluded.provider_order_reference,encrypted_rec_token=COALESCE(excluded.encrypted_rec_token,workspace_subscriptions.encrypted_rec_token),encrypted_rec_token_key_id=COALESCE(excluded.encrypted_rec_token_key_id,workspace_subscriptions.encrypted_rec_token_key_id),past_due_since=CASE WHEN excluded.status='past_due' THEN COALESCE(workspace_subscriptions.past_due_since,excluded.past_due_since) ELSE NULL END,updated_at=excluded.updated_at`)
            .bind(crypto.randomUUID(),order.workspace_id,order.plan_id,status,order.billing_interval,approved?now:null,currentPeriodEnd,now,now,verified.orderReference,recToken?.ciphertext??null,recToken?.keyId??null,status==="past_due"?now:null).run();
      },
      complete:async(fingerprint,verified)=>{await db.prepare("UPDATE wayforpay_events SET processing_status='processed',canonical_status=?,processed_at=?,locked_until=NULL WHERE event_fingerprint=?").bind(verified.transactionStatus,Date.now(),fingerprint).run()},
      release:async(fingerprint)=>{await db.prepare("UPDATE wayforpay_events SET processing_status='pending',locked_until=NULL WHERE event_fingerprint=? AND processing_status='processing'").bind(fingerprint).run()}
    });
    if(result==="duplicate")return NextResponse.json(wayForPayAck(event.orderReference,Date.now(),credentials.secret));
    return NextResponse.json(wayForPayAck(event.orderReference,Date.now(),credentials.secret));
  }catch(error){
    if(error instanceof Error&&error.message==="INVALID_WAYFORPAY_SIGNATURE")return NextResponse.json({error:"invalid_signature"},{status:401});
    if(error instanceof Error&&error.message==="UNKNOWN_WAYFORPAY_ORDER")return NextResponse.json({error:"unknown_order"},{status:404});
    return NextResponse.json({error:"callback_processing_failed"},{status:503});
  }
}
