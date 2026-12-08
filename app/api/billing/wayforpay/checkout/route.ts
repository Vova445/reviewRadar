import { NextResponse } from "next/server";
import { authenticatedUser } from "../../../../../server/d1-auth";
import { readyDatabase } from "../../../../../server/d1";
import { requireWorkspaceCapability, requestedWorkspaceId } from "../../../../../server/workspace-auth";
import { signPurchase, type WayForPayConfig } from "../../../../../server/wayforpay";
import { ensureWayForPayPlan } from "../../../../../server/wayforpay-plans";

export const dynamic="force-dynamic";
export async function POST(request:Request){
  const auth=await authenticatedUser(request);if(!auth)return NextResponse.json({error:"unauthorized"},{status:401});
  const member=await requireWorkspaceCapability(auth.user.id,requestedWorkspaceId(request),"billing:manage");if(!member)return NextResponse.json({error:"workspace_not_found"},{status:404});
  const credentials:WayForPayConfig={merchantAccount:process.env.WAYFORPAY_MERCHANT_ACCOUNT?.trim()||"",merchantDomain:process.env.WAYFORPAY_MERCHANT_DOMAIN?.trim()||"",secret:process.env.WAYFORPAY_SECRET?.trim()||"",merchantPassword:process.env.WAYFORPAY_MERCHANT_PASSWORD?.trim()||""};
  if(Object.values(credentials).some(value=>!value))return NextResponse.json({error:"wayforpay_not_configured"},{status:503});
  const body=await request.json().catch(()=>null) as {planCode?:unknown;interval?:unknown}|null;
  if(typeof body?.planCode!=="string"||!(body.interval==="monthly"||body.interval==="annual"))return NextResponse.json({error:"invalid_input"},{status:400});
  const db=await readyDatabase();let plan;try{plan=await ensureWayForPayPlan(db,body.planCode)}catch{return NextResponse.json({error:"wayforpay_plan_configuration_invalid"},{status:503})}
  if(!plan)return NextResponse.json({error:"plan_not_found"},{status:404});
  const amountCents=body.interval==="annual"?plan.annual_price_cents:plan.monthly_price_cents;if(!amountCents||amountCents<1)return NextResponse.json({error:"plan_interval_unavailable"},{status:409});
  const current=await db.prepare("SELECT status FROM workspace_subscriptions WHERE workspace_id=? LIMIT 1").bind(member.workspaceId).first<{status:string}>();if(current?.status==="active")return NextResponse.json({error:"subscription_already_active"},{status:409});
  const now=Date.now(),amount=amountCents/100,orderReference=`rr-${member.workspaceId}-${crypto.randomUUID()}`,base=(process.env.APP_BASE_URL||new URL(request.url).origin).replace(/\/$/,"");
  const fields=signPurchase(credentials,{orderReference,orderDate:Math.floor(now/1000),amount,currency:"UAH",productName:[`ReviewRadar ${plan.name}`],productCount:[1],productPrice:[amount],serviceUrl:`${base}/api/billing/wayforpay/webhook`,returnUrl:`${base}/dashboard?tab=settings&billing=return`,clientEmail:auth.user.email,regularMode:body.interval==="annual"?"yearly":"monthly"});
  await db.batch([
    db.prepare("INSERT INTO wayforpay_orders(order_reference,workspace_id,plan_id,billing_interval,amount,currency,status,created_at,updated_at) VALUES(?,?,?,?,?,'UAH','pending',?,?)").bind(orderReference,member.workspaceId,plan.id,body.interval,amount,now,now),
    db.prepare(`INSERT INTO workspace_subscriptions(id,workspace_id,plan_id,status,billing_interval,cancel_at_period_end,created_at,updated_at,provider,provider_order_reference)
      VALUES(?,?,?,'trialing',?,0,?,?,'wayforpay',?) ON CONFLICT(workspace_id) DO UPDATE SET plan_id=excluded.plan_id,status='trialing',cancel_at_period_end=0,billing_interval=excluded.billing_interval,provider='wayforpay',provider_order_reference=excluded.provider_order_reference,encrypted_rec_token=NULL,encrypted_rec_token_key_id=NULL,past_due_since=NULL,updated_at=excluded.updated_at`)
      .bind(crypto.randomUUID(),member.workspaceId,plan.id,body.interval,now,now,orderReference)
  ]);
  return NextResponse.json({url:"https://secure.wayforpay.com/pay",fields,orderReference},{status:201});
}
