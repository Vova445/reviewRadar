type StripeSubResponse={id:string;status:string;cancel_at_period_end?:boolean;current_period_start?:number;current_period_end?:number;items?:{data?:{current_period_start?:number;current_period_end?:number}[]}};
export function normalizeStripeSubscriptionStatus(status:string){switch(status){case"active":return"active";case"trialing":return"trialing";case"past_due":return"past_due";case"canceled":case"unpaid":case"incomplete":case"incomplete_expired":case"paused":return"canceled";default:return"past_due"}}

export async function reconcileStripeSubscriptions(db:D1Database,secret=process.env.STRIPE_SECRET_KEY?.trim(),now=Date.now(),fetcher:typeof fetch=fetch){
  if(!secret)return{skipped:true,checked:0,updated:0};
  const {results}=await db.prepare("SELECT workspace_id,provider_subscription_id,status FROM workspace_subscriptions WHERE (provider='stripe' OR provider IS NULL) AND provider_subscription_id IS NOT NULL ORDER BY updated_at").all<{workspace_id:string;provider_subscription_id:string;status:string}>();let updated=0,checked=0;
  for(const row of results){
    const response=await fetcher(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(row.provider_subscription_id)}`,{headers:{Authorization:`Bearer ${secret}`,"Stripe-Version":"2025-04-30.basil"}});
    if(!response.ok)throw new Error(`STRIPE_RECONCILIATION_HTTP_${response.status}`);
    const remote=await response.json() as StripeSubResponse;if(remote.id!==row.provider_subscription_id)throw new Error("STRIPE_SUBSCRIPTION_ID_MISMATCH");checked++;
    const status=normalizeStripeSubscriptionStatus(remote.status),item=remote.items?.data?.[0],start=(item?.current_period_start??remote.current_period_start??null),end=(item?.current_period_end??remote.current_period_end??null),periodStart=start==null?null:start*1000,periodEnd=end==null?null:end*1000;
    const result=await db.prepare(`UPDATE workspace_subscriptions SET provider='stripe',status=?,past_due_since=CASE WHEN ?='past_due' THEN CASE WHEN status='past_due' THEN COALESCE(past_due_since,?) ELSE ? END ELSE NULL END,cancel_at_period_end=?,current_period_start=COALESCE(?,current_period_start),current_period_end=COALESCE(?,current_period_end),updated_at=? WHERE workspace_id=? AND (provider='stripe' OR provider IS NULL) AND provider_subscription_id=?`)
      .bind(status,status,now,now,remote.cancel_at_period_end?1:0,periodStart,periodEnd,now,row.workspace_id,row.provider_subscription_id).run();updated+=Number(result.meta.changes??0);
  }
  return{skipped:false,checked,updated};
}
