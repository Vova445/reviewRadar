import { monthKey } from "./ai-review";

export type EntitlementMetric="locations"|"reviews"|"ai_analyses"|"team_members";
export type EntitlementDecision={allowed:boolean;limit:number;used:number;alreadyReserved:boolean;status:string};
export class EntitlementLimitError extends Error { constructor(readonly metric:EntitlementMetric,readonly limit:number,readonly used:number){super(`ENTITLEMENT_LIMIT:${metric}`);this.name="EntitlementLimitError"} }
export const FREE_LIMITS:Record<EntitlementMetric,number>={locations:1,reviews:100,ai_analyses:10,team_members:1};
const GRACE_MS_DAY=86_400_000;
export function isPastDueWithinGrace(since:number| null,updatedAt:number,graceDays:number,now=Date.now()){
  return now-(since??updatedAt)<Math.max(0,graceDays)*GRACE_MS_DAY;
}

function periodKey(metric:EntitlementMetric,now:number){return metric==="locations"||metric==="team_members"?"lifetime":monthKey(new Date(now))}
function baseline(db:D1Database,workspaceId:string,metric:EntitlementMetric,period:string){
  if(metric==="locations")return db.prepare("SELECT COUNT(*) used FROM locations WHERE workspace_id=?").bind(workspaceId).first<{used:number}>();
  if(metric==="team_members")return db.prepare("SELECT COUNT(*) used FROM workspace_members WHERE workspace_id=?").bind(workspaceId).first<{used:number}>();
  if(metric==="ai_analyses")return db.prepare("SELECT ai_analyses used FROM workspace_usage_monthly WHERE workspace_id=? AND period_month=?").bind(workspaceId,period).first<{used:number}>();
  return db.prepare("SELECT COUNT(*) used FROM reviews WHERE workspace_id=? AND created_at>=? AND created_at<?").bind(workspaceId,Date.parse(`${period}-01T00:00:00.000Z`),nextMonth(period)).first<{used:number}>();
}
function nextMonth(period:string){const[year,month]=period.split("-").map(Number);return Date.UTC(year,month,1)}

export async function entitlementLimit(db:D1Database,workspaceId:string,metric:EntitlementMetric,now=Date.now()):Promise<{limit:number;status:string;grace:boolean}>{
  const subscription=await db.prepare(`SELECT s.status,s.updated_at,s.past_due_since,p.location_limit,p.review_limit_monthly,p.ai_analysis_limit_monthly,p.team_member_limit,p.grace_period_days
    FROM workspace_subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.workspace_id=? LIMIT 1`).bind(workspaceId).first<{status:string;updated_at:number;past_due_since:number|null;location_limit:number;review_limit_monthly:number;ai_analysis_limit_monthly:number;team_member_limit:number;grace_period_days:number}>();
  const status=subscription?.status??"free";const grace=!!subscription&&status==="past_due"&&isPastDueWithinGrace(subscription.past_due_since,subscription.updated_at,subscription.grace_period_days,now);
  const usable=!!subscription&&(status==="active"||status==="trialing"||grace);
  if(!usable){const free=await db.prepare("SELECT location_limit,review_limit_monthly,ai_analysis_limit_monthly,team_member_limit FROM plans WHERE code='free' AND active=1 LIMIT 1").bind().first<{location_limit:number;review_limit_monthly:number;ai_analysis_limit_monthly:number;team_member_limit:number}>();const freeLimit=free?(metric==="locations"?free.location_limit:metric==="reviews"?free.review_limit_monthly:metric==="ai_analyses"?free.ai_analysis_limit_monthly:free.team_member_limit):FREE_LIMITS[metric];return{limit:Math.max(0,Number(freeLimit)||0),status,grace:false}}
  const limit=metric==="locations"?subscription.location_limit:metric==="reviews"?subscription.review_limit_monthly:metric==="ai_analyses"?subscription.ai_analysis_limit_monthly:subscription.team_member_limit;
  return{limit:Math.max(0,Number(limit)||0),status,grace};
}

export async function exportRowLimit(db:D1Database,workspaceId:string,now=Date.now()):Promise<{limit:number;status:string;grace:boolean}>{
  const subscription=await db.prepare(`SELECT s.status,s.updated_at,s.past_due_since,p.export_row_limit,p.grace_period_days
    FROM workspace_subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.workspace_id=? LIMIT 1`).bind(workspaceId).first<{status:string;updated_at:number;past_due_since:number|null;export_row_limit:number;grace_period_days:number}>();
  const status=subscription?.status??"free",grace=!!subscription&&status==="past_due"&&isPastDueWithinGrace(subscription.past_due_since,subscription.updated_at,subscription.grace_period_days,now);
  if(subscription&&(status==="active"||status==="trialing"||grace))return{limit:Math.max(0,Math.floor(Number(subscription.export_row_limit)||0)),status,grace};
  const free=await db.prepare("SELECT export_row_limit FROM plans WHERE code='free' AND active=1 LIMIT 1").first<{export_row_limit:number}>();
  return{limit:Math.max(0,Math.floor(Number(free?.export_row_limit??1000)||0)),status,grace:false};
}

export async function reserveEntitlement(db:D1Database,args:{workspaceId:string;metric:EntitlementMetric;eventKey:string;now?:number}):Promise<EntitlementDecision>{
  const now=args.now??Date.now(),period=periodKey(args.metric,now),policy=await entitlementLimit(db,args.workspaceId,args.metric,now);
  const initial=await baseline(db,args.workspaceId,args.metric,period);const initialUsed=Math.max(0,Number(initial?.used??0));
  await db.prepare("INSERT OR IGNORE INTO workspace_entitlement_counters(workspace_id,metric,period_key,used,updated_at) VALUES(?,?,?,?,?)").bind(args.workspaceId,args.metric,period,initialUsed,now).run();
  const reservation=await db.batch([
    db.prepare(`UPDATE workspace_entitlement_counters SET used=used+1,updated_at=? WHERE workspace_id=? AND metric=? AND period_key=? AND used<?
      AND NOT EXISTS(SELECT 1 FROM workspace_entitlement_events WHERE workspace_id=? AND metric=? AND period_key=? AND event_key=?)`)
      .bind(now,args.workspaceId,args.metric,period,policy.limit,args.workspaceId,args.metric,period,args.eventKey),
    db.prepare(`INSERT INTO workspace_entitlement_events(workspace_id,metric,period_key,event_key,created_at)
      SELECT ?,?,?,?,? WHERE changes()=1 ON CONFLICT(workspace_id,metric,period_key,event_key) DO NOTHING`)
      .bind(args.workspaceId,args.metric,period,args.eventKey,now),
  ]);
  const event=await db.prepare("SELECT 1 reserved FROM workspace_entitlement_events WHERE workspace_id=? AND metric=? AND period_key=? AND event_key=? LIMIT 1").bind(args.workspaceId,args.metric,period,args.eventKey).first<{reserved:number}>();
  const counter=await db.prepare("SELECT used FROM workspace_entitlement_counters WHERE workspace_id=? AND metric=? AND period_key=? LIMIT 1").bind(args.workspaceId,args.metric,period).first<{used:number}>();
  return{allowed:!!event,limit:policy.limit,used:Number(counter?.used??initialUsed),alreadyReserved:!!event&&Number(reservation[0]?.meta.changes??0)===0,status:policy.status};
}

export async function releaseEntitlement(db:D1Database,args:{workspaceId:string;metric:EntitlementMetric;eventKey:string;now?:number}){
  const now=args.now??Date.now(),period=periodKey(args.metric,now);
  await db.batch([
    db.prepare("DELETE FROM workspace_entitlement_events WHERE workspace_id=? AND metric=? AND period_key=? AND event_key=?").bind(args.workspaceId,args.metric,period,args.eventKey),
    db.prepare("UPDATE workspace_entitlement_counters SET used=MAX(0,used-1),updated_at=? WHERE workspace_id=? AND metric=? AND period_key=? AND changes()=1").bind(now,args.workspaceId,args.metric,period),
  ]);
}

export async function reconcileEntitlementCounters(db:D1Database,now=Date.now()){
  const workspaces=await db.prepare("SELECT id FROM workspaces").all<{id:string}>(),period=monthKey(new Date(now)),start=Date.parse(`${period}-01T00:00:00.000Z`),end=nextMonth(period);let updated=0;
  for(const{ id }of workspaces.results){
    const [locations,members,reviews,analyses,locationEvents,memberEvents,reviewEvents,analysisEvents]=await Promise.all([
      db.prepare("SELECT COUNT(*) used FROM locations WHERE workspace_id=?").bind(id).first<{used:number}>(),
      db.prepare("SELECT COUNT(*) used FROM workspace_members WHERE workspace_id=?").bind(id).first<{used:number}>(),
      db.prepare("SELECT COUNT(*) used FROM reviews WHERE workspace_id=? AND created_at>=? AND created_at<?").bind(id,start,end).first<{used:number}>(),
      db.prepare("SELECT ai_analyses used FROM workspace_usage_monthly WHERE workspace_id=? AND period_month=?").bind(id,period).first<{used:number}>(),
      db.prepare("SELECT COUNT(*) used FROM workspace_entitlement_events WHERE workspace_id=? AND metric='locations' AND period_key='lifetime'").bind(id).first<{used:number}>(),
      db.prepare("SELECT COUNT(*) used FROM workspace_entitlement_events WHERE workspace_id=? AND metric='team_members' AND period_key='lifetime'").bind(id).first<{used:number}>(),
      db.prepare("SELECT COUNT(*) used FROM workspace_entitlement_events WHERE workspace_id=? AND metric='reviews' AND period_key=?").bind(id,period).first<{used:number}>(),
      db.prepare("SELECT COUNT(*) used FROM workspace_entitlement_events WHERE workspace_id=? AND metric='ai_analyses' AND period_key=?").bind(id,period).first<{used:number}>(),
    ]);
    for(const[metric,count,key]of [["locations",Math.max(Number(locations?.used??0),Number(locationEvents?.used??0)),"lifetime"],["team_members",Math.max(Number(members?.used??0),Number(memberEvents?.used??0)),"lifetime"],["reviews",Math.max(Number(reviews?.used??0),Number(reviewEvents?.used??0)),period],["ai_analyses",Math.max(Number(analyses?.used??0),Number(analysisEvents?.used??0)),period]] as [EntitlementMetric,number,string][]){
      await db.prepare("INSERT INTO workspace_entitlement_counters(workspace_id,metric,period_key,used,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(workspace_id,metric,period_key) DO UPDATE SET used=excluded.used,updated_at=excluded.updated_at").bind(id,metric,key,Number(count),now).run();updated++;
    }
    await db.prepare("INSERT INTO workspace_usage_monthly(workspace_id,period_month,imported_reviews) VALUES(?,?,?) ON CONFLICT(workspace_id,period_month) DO UPDATE SET imported_reviews=MAX(imported_reviews,excluded.imported_reviews)").bind(id,period,Number(reviews?.used??0)).run();
    await db.prepare("DELETE FROM workspace_entitlement_events WHERE workspace_id=? AND period_key!='lifetime' AND period_key!=?").bind(id,period).run();
  }
  return{workspaces:workspaces.results.length,counters:updated};
}
