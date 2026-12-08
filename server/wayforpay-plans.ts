type ConfiguredPlan={code:string;name:string;monthlyPriceCents:number;annualPriceCents?:number|null;locationLimit?:number;reviewLimitMonthly?:number;aiAnalysisLimitMonthly?:number;teamMemberLimit?:number;gracePeriodDays?:number;exportRowLimit?:number;entitlements?:Record<string,unknown>};

export async function ensureWayForPayPlan(db:D1Database,code:string){
  const raw=process.env.WAYFORPAY_PLAN_CATALOG?.trim();
  if(raw){let parsed:unknown;try{parsed=JSON.parse(raw)}catch{throw new Error("INVALID_WAYFORPAY_PLAN_CATALOG")};if(!Array.isArray(parsed))throw new Error("INVALID_WAYFORPAY_PLAN_CATALOG");
    for(const value of parsed){if(!value||typeof value!=="object")throw new Error("INVALID_WAYFORPAY_PLAN_CATALOG");const plan=value as ConfiguredPlan;if(typeof plan.code!=="string"||!/^[a-z0-9_-]{2,48}$/i.test(plan.code)||typeof plan.name!=="string"||!Number.isInteger(plan.monthlyPriceCents)||plan.monthlyPriceCents<1||(plan.annualPriceCents!=null&&(!Number.isInteger(plan.annualPriceCents)||plan.annualPriceCents<1))||(plan.exportRowLimit!=null&&(!Number.isInteger(plan.exportRowLimit)||plan.exportRowLimit<1||plan.exportRowLimit>1_000_000)))throw new Error("INVALID_WAYFORPAY_PLAN_CATALOG");
      await db.prepare(`INSERT INTO plans(id,code,name,monthly_price_cents,annual_price_cents,location_limit,review_limit_monthly,entitlements,active,ai_analysis_limit_monthly,team_member_limit,grace_period_days,export_row_limit) VALUES(?,?,?,?,?,?,?,?,1,?,?,?,?)
        ON CONFLICT(code) DO UPDATE SET name=excluded.name,monthly_price_cents=excluded.monthly_price_cents,annual_price_cents=excluded.annual_price_cents,location_limit=excluded.location_limit,review_limit_monthly=excluded.review_limit_monthly,entitlements=excluded.entitlements,ai_analysis_limit_monthly=excluded.ai_analysis_limit_monthly,team_member_limit=excluded.team_member_limit,grace_period_days=excluded.grace_period_days,export_row_limit=excluded.export_row_limit,active=1`)
        .bind(`wayforpay-${plan.code}`,plan.code,plan.name,plan.monthlyPriceCents,plan.annualPriceCents??null,plan.locationLimit??1,plan.reviewLimitMonthly??100,JSON.stringify(plan.entitlements??{}),plan.aiAnalysisLimitMonthly??10,plan.teamMemberLimit??1,plan.gracePeriodDays??7,plan.exportRowLimit??10000).run();
    }
  }
  return db.prepare("SELECT id,code,name,monthly_price_cents,annual_price_cents FROM plans WHERE code=? AND active=1 LIMIT 1").bind(code).first<{id:string;code:string;name:string;monthly_price_cents:number;annual_price_cents:number|null}>();
}
