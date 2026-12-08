import { NextResponse } from "next/server";
import { authenticatedUser } from "../../../../../server/d1-auth";
import { readyDatabase } from "../../../../../server/d1";
import { requireWorkspaceCapability, requestedWorkspaceId } from "../../../../../server/workspace-auth";
import { regularRequest, type WayForPayConfig } from "../../../../../server/wayforpay";

export const dynamic="force-dynamic";
export async function POST(request:Request){
  const auth=await authenticatedUser(request);if(!auth)return NextResponse.json({error:"unauthorized"},{status:401});
  const member=await requireWorkspaceCapability(auth.user.id,requestedWorkspaceId(request),"billing:manage");if(!member)return NextResponse.json({error:"workspace_not_found"},{status:404});
  const config:WayForPayConfig={merchantAccount:process.env.WAYFORPAY_MERCHANT_ACCOUNT?.trim()||"",merchantDomain:process.env.WAYFORPAY_MERCHANT_DOMAIN?.trim()||"",secret:process.env.WAYFORPAY_SECRET?.trim()||"",merchantPassword:process.env.WAYFORPAY_MERCHANT_PASSWORD?.trim()||""};if(Object.values(config).some(value=>!value))return NextResponse.json({error:"wayforpay_not_configured"},{status:503});
  const db=await readyDatabase();const sub=await db.prepare("SELECT status,provider,provider_order_reference FROM workspace_subscriptions WHERE workspace_id=? LIMIT 1").bind(member.workspaceId).first<{status:string;provider:string|null;provider_order_reference:string|null}>();if(!sub||sub.provider!=="wayforpay"||!sub.provider_order_reference)return NextResponse.json({error:"subscription_not_found"},{status:404});if(sub.status==="canceled")return NextResponse.json({ok:true,status:"canceled"});
  try{const response=await fetch("https://api.wayforpay.com/regularApi",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(regularRequest(config,"REMOVE",sub.provider_order_reference))});if(!response.ok)throw new Error();const result=await response.json() as {reasonCode?:number|string;reason?:string};if(String(result.reasonCode)!=="4100"&&String(result.reason||"").toLowerCase()!=="ok")return NextResponse.json({error:"wayforpay_cancel_rejected"},{status:502});await db.prepare("UPDATE workspace_subscriptions SET status='canceled',cancel_at_period_end=1,past_due_since=NULL,updated_at=? WHERE workspace_id=? AND provider='wayforpay'").bind(Date.now(),member.workspaceId).run();return NextResponse.json({ok:true,status:"canceled"});}catch{return NextResponse.json({error:"wayforpay_unavailable"},{status:503})}
}
