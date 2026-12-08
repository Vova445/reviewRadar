import { describe, expect, it } from "vitest";
import { isPastDueWithinGrace, reserveEntitlement } from "./entitlements";
import { normalizeStripeSubscriptionStatus } from "./stripe-reconciliation";

function fakeDb() {
  const counters = new Map<string, number>();
  const events = new Set<string>();
  const key = (w: string, m: string, p: string) => `${w}:${m}:${p}`;
  const eventKey = (w: string, m: string, p: string, e: string) => `${key(w, m, p)}:${e}`;
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            sql, args,
            async first() {
              if (sql.includes("FROM workspace_subscriptions")) return null;
              if (sql.includes("COUNT(*) used FROM locations")) return { used: 0 };
              if (sql.includes("COUNT(*) used FROM workspace_members")) return { used: 0 };
              if (sql.includes("COUNT(*) used FROM reviews")) return { used: 0 };
              if (sql.includes("ai_analyses used FROM workspace_usage_monthly")) return { used: 0 };
              if (sql.includes("FROM workspace_entitlement_events")) {
                return events.has(eventKey(String(args[0]), String(args[1]), String(args[2]), String(args[3]))) ? { reserved: 1 } : null;
              }
              if (sql.includes("SELECT used FROM workspace_entitlement_counters")) {
                return { used: counters.get(key(String(args[0]), String(args[1]), String(args[2]))) ?? 0 };
              }
              return null;
            },
            async run() {
              if (sql.startsWith("INSERT OR IGNORE INTO workspace_entitlement_counters")) {
                const counterKey = key(String(args[0]), String(args[1]), String(args[2]));
                if (!counters.has(counterKey)) counters.set(counterKey, Number(args[3]));
                return { meta: { changes: 1 } };
              }
              return { meta: { changes: 0 } };
            },
          };
        },
      };
    },
    async batch(statements: { sql: string; args: unknown[] }[]) {
      const args = statements[0].args;
      const workspace = String(args[1]), metric = String(args[2]), period = String(args[3]);
      const requestedEvent = String(args[8]), counterKey = key(workspace, metric, period);
      const fullEventKey = eventKey(workspace, metric, period, requestedEvent);
      let changed = 0;
      if ((counters.get(counterKey) ?? 0) < Number(args[4]) && !events.has(fullEventKey)) {
        counters.set(counterKey, (counters.get(counterKey) ?? 0) + 1);
        events.add(fullEventKey);
        changed = 1;
      }
      return [{ meta: { changes: changed } }, { meta: { changes: changed } }];
    },
  };
  return db as unknown as D1Database;
}

describe("server entitlement reservations", () => {
  it("blocks direct server actions after the plan quota is consumed", async () => {
    const db = fakeDb();
    await expect(reserveEntitlement(db, { workspaceId: "w", metric: "locations", eventKey: "loc-1", now: Date.UTC(2026, 0, 5) })).resolves.toMatchObject({ allowed: true, limit: 1 });
    await expect(reserveEntitlement(db, { workspaceId: "w", metric: "locations", eventKey: "loc-2", now: Date.UTC(2026, 0, 5) })).resolves.toMatchObject({ allowed: false, limit: 1, used: 1 });
  });
  it("reserves the same idempotency key only once", async () => {
    const db = fakeDb();
    const args = { workspaceId: "w", metric: "locations" as const, eventKey: "loc-1", now: Date.UTC(2026, 0, 5) };
    await reserveEntitlement(db, args);
    await expect(reserveEntitlement(db, args)).resolves.toMatchObject({ allowed: true, used: 1 });
  });
  it("keeps paid entitlements during grace and expires them at the deadline",()=>{
    const now=Date.UTC(2026,0,10),pastDueSince=Date.UTC(2026,0,3);
    expect(isPastDueWithinGrace(pastDueSince,pastDueSince,7,now-1)).toBe(true);
    expect(isPastDueWithinGrace(pastDueSince,pastDueSince,7,now)).toBe(false);
  });
  it("maps Stripe statuses into the four-state local lifecycle",()=>{
    expect(normalizeStripeSubscriptionStatus("trialing")).toBe("trialing");
    expect(normalizeStripeSubscriptionStatus("past_due")).toBe("past_due");
    expect(normalizeStripeSubscriptionStatus("unpaid")).toBe("canceled");
    expect(normalizeStripeSubscriptionStatus("active")).toBe("active");
  });
});
