import { describe, expect, it, vi } from "vitest";
import { deliverPendingAlerts, queueAlertEvent } from "./alert-delivery";
import { encryptProviderToken } from "./token-encryption";

describe("alert delivery",()=>{
  it("deduplicates a repeated event and sends it once",async()=>{
    process.env.OAUTH_TOKEN_ENCRYPTION_KEY_ID="default";process.env.OAUTH_TOKEN_ENCRYPTION_KEYS=JSON.stringify({default:"a-secure-test-encryption-key-with-32-bytes-minimum"});
    const encrypted=await encryptProviderToken("alerts@example.test"),deliveries=new Map<string,any>(),now=Date.now();
    const db={prepare(sql:string){let args:any[]=[];return{bind(...values:any[]){args=values;return this},async all(){if(sql.includes("FROM alert_rules"))return{results:[{id:"r",threshold_value:null,period_minutes:1440}]};if(sql.includes("FROM alert_rule_channels"))return{results:[{id:"c"}]};if(sql.includes("FROM notification_deliveries d JOIN notification_channels"))return{results:[...deliveries.values()].filter(d=>["queued","retry"].includes(d.status)).map(d=>({...d,workspace_id:"w",alert_rule_id:"r",channel_id:"c",type:"email",encrypted_destination:encrypted.ciphertext,encryption_key_id:encrypted.keyId,timezone:"Europe/Kyiv",quiet_start:null,quiet_end:null}))};return{results:[]}},async first(){return null},async run(){if(sql.includes("INSERT OR IGNORE INTO notification_deliveries")){const key=String(args[4]);if(!deliveries.has(key))deliveries.set(key,{id:args[0],workspace_id:args[1],alert_rule_id:args[2],channel_id:args[3],event_key:key,status:"queued",attempts:0,payload_json:args[7]})}else if(sql.includes("UPDATE notification_deliveries SET status='sending'")){const row=[...deliveries.values()].find(d=>d.id===args[1]);if(!row||row.status!=="queued")return{meta:{changes:0}};row.status="sending";return{meta:{changes:1}}}else if(sql.includes("SET status='sent'")){const row=[...deliveries.values()].find(d=>d.id===args[1]);row.status="sent"}return{meta:{changes:1}}}}}} as unknown as D1Database;
    const event={workspaceId:"w",eventType:"new_review",eventKey:"review-1",title:"New review",message:"A new review arrived."};await queueAlertEvent(db,event);await queueAlertEvent(db,event);
    const send=vi.fn(async()=>{});await deliverPendingAlerts(db,{RESEND_API_KEY:"test",EMAIL_FROM:"ReviewRadar <test@example.test>",APP_BASE_URL:"https://example.test"},now+1,{email:send});
    expect(deliveries.size).toBe(1);expect([...deliveries.values()][0].status).toBe("sent");expect(send).toHaveBeenCalledTimes(1);
  });
});
