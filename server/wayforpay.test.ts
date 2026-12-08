import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { nextSubscriptionStatus, processWayForPayCallback, type WayForPayCallback, type WayForPayStatus } from "./wayforpay";

const config={merchantAccount:"merchant",secret:"test-secret"};
function signed(status:string,authCode:string):WayForPayCallback {
  const event:WayForPayCallback={merchantAccount:"merchant",orderReference:"order-1",amount:"100.00",currency:"UAH",authCode,cardPan:"41****1111",transactionStatus:status,reasonCode:"1100",merchantSignature:""};
  const payload=[event.merchantAccount,event.orderReference,event.amount,event.currency,event.authCode,event.cardPan,event.transactionStatus,event.reasonCode].join(";");
  event.merchantSignature=createHmac("md5",config.secret).update(payload).digest("hex");return event;
}
function harness(canonicalStatus:string){const seen=new Set<string>(),completed=new Set<string>();let checks=0,applies=0,state:WayForPayStatus="trialing";const process=(event:WayForPayCallback)=>processWayForPayCallback({event,config,reserve:async(key)=>{if(completed.has(key))return"processed";if(seen.has(key))return"duplicate";seen.add(key);return"acquired"},checkStatus:async()=>{checks++;return{transactionStatus:canonicalStatus}},isCanonicalValid:()=>true,apply:async(_event,value)=>{applies++;state=nextSubscriptionStatus(state,value.transactionStatus)},complete:async(key)=>{completed.add(key)},release:async(key)=>{seen.delete(key)}});return{process,get checks(){return checks},get applies(){return applies},get state(){return state}}}

describe("WayForPay callback processing",()=>{
  it("deduplicates a replay after processing",async()=>{const h=harness("Approved"),event=signed("Approved","auth-1");await expect(h.process(event)).resolves.toBe("processed");await expect(h.process(event)).resolves.toBe("duplicate");expect(h.checks).toBe(1);expect(h.applies).toBe(1)});
  it("does not apply two callbacks with the same fingerprint",async()=>{const h=harness("Approved"),event=signed("Approved","auth-2");await h.process(event);await expect(h.process({...event})).resolves.toBe("duplicate");expect(h.applies).toBe(1)});
  it("rejects an invalid merchant signature before reserving an event",async()=>{const h=harness("Approved"),event=signed("Approved","auth-3");event.merchantSignature="0".repeat(32);await expect(h.process(event)).rejects.toThrow("INVALID_WAYFORPAY_SIGNATURE");expect(h.checks).toBe(0);expect(h.applies).toBe(0)});
  it("uses the provider's current status when a delayed callback arrives out of order",async()=>{const h=harness("Approved");await h.process(signed("Declined","old-decline"));expect(h.state).toBe("active");expect(h.applies).toBe(1)});
  it("keeps cancellation terminal against delayed successful callbacks",()=>{expect(nextSubscriptionStatus("canceled","Approved")).toBe("canceled")});
});
