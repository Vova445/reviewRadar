import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export type WayForPayStatus = "trialing" | "active" | "past_due" | "canceled";
export type WayForPayCallback = {
  merchantAccount: string; orderReference: string; merchantSignature: string;
  amount: string | number; currency: string; authCode?: string; cardPan?: string;
  transactionStatus: string; reasonCode?: string | number; recToken?: string;
};
export type WayForPayConfig = { merchantAccount: string; merchantDomain: string; secret: string; merchantPassword: string };

function digest(value: string, secret: string) { return createHmac("md5", secret).update(value, "utf8").digest("hex"); }
function equalHex(left: string, right: string) {
  if (!/^[a-f\d]{32}$/i.test(left) || !/^[a-f\d]{32}$/i.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}
export function callbackSignatureBase(event: WayForPayCallback) {
  return [event.merchantAccount,event.orderReference,event.amount,event.currency,event.authCode??"",event.cardPan??"",event.transactionStatus,event.reasonCode??""].join(";");
}
export function verifyWayForPayCallback(event: WayForPayCallback, config: Pick<WayForPayConfig,"merchantAccount"|"secret">) {
  return event.merchantAccount === config.merchantAccount && equalHex(digest(callbackSignatureBase(event),config.secret),event.merchantSignature);
}
export function wayForPayEventFingerprint(event: WayForPayCallback) {
  return createHash("sha256").update(callbackSignatureBase(event),"utf8").digest("hex");
}
export function signPurchase(config: WayForPayConfig, input: { orderReference:string; orderDate:number; amount:number; currency:string; productName:string[]; productCount:number[]; productPrice:number[]; serviceUrl:string; returnUrl:string; clientEmail:string; regularMode?:string }) {
  const signable=[config.merchantAccount,config.merchantDomain,input.orderReference,input.orderDate,input.amount.toFixed(2),input.currency,...input.productName,...input.productCount.map(String),...input.productPrice.map(x=>x.toFixed(2))].join(";");
  return {merchantAccount:config.merchantAccount,merchantAuthType:"SimpleSignature",merchantDomainName:config.merchantDomain,merchantSignature:digest(signable,config.secret),apiVersion:1,orderReference:input.orderReference,orderDate:input.orderDate,amount:input.amount.toFixed(2),currency:input.currency,productName:input.productName,productCount:input.productCount,productPrice:input.productPrice.map(x=>x.toFixed(2)),serviceUrl:input.serviceUrl,returnUrl:input.returnUrl,clientEmail:input.clientEmail,defaultPaymentSystem:"card",...(input.regularMode?{regularMode:input.regularMode,regularBehavior:"preset",regularOn:1}:{})};
}
export function verifyWayForPayStatus(result: WayForPayCallback, config: Pick<WayForPayConfig,"merchantAccount"|"secret">) {
  return result.merchantAccount===config.merchantAccount&&equalHex(digest(callbackSignatureBase(result),config.secret),result.merchantSignature);
}
export function checkStatusRequest(config:WayForPayConfig,orderReference:string) {
  return {transactionType:"CHECK_STATUS",merchantAccount:config.merchantAccount,orderReference,merchantSignature:digest(`${config.merchantAccount};${orderReference}`,config.secret),apiVersion:1};
}
export function regularRequest(config:WayForPayConfig,requestType:"STATUS"|"REMOVE",orderReference:string) {
  return {requestType,merchantAccount:config.merchantAccount,merchantPassword:config.merchantPassword,orderReference};
}
export function wayForPayAck(orderReference:string,time:number,secret:string) {
  const status="accept";
  return {orderReference,status,time,signature:digest(`${orderReference};${status};${time}`,secret)};
}
export function nextSubscriptionStatus(current:WayForPayStatus,verifiedTransactionStatus:string):WayForPayStatus {
  if(current==="canceled") return "canceled";
  const status=verifiedTransactionStatus.toLowerCase();
  if(status==="approved"||status==="completed") return "active";
  if(status==="declined"||status==="expired"||status==="failure") return "past_due";
  return current;
}

export async function processWayForPayCallback<T>(args:{event:WayForPayCallback;config:Pick<WayForPayConfig,"merchantAccount"|"secret">;reserve:(fingerprint:string,event:WayForPayCallback)=>Promise<"acquired"|"duplicate"|"processed">;checkStatus:(orderReference:string)=>Promise<T>;apply:(event:WayForPayCallback,canonical:T)=>Promise<void>;complete:(fingerprint:string,canonical:T)=>Promise<void>;release:(fingerprint:string)=>Promise<void>;isCanonicalValid:(value:T)=>boolean}):Promise<"processed"|"duplicate"> {
  if(!verifyWayForPayCallback(args.event,args.config)) throw new Error("INVALID_WAYFORPAY_SIGNATURE");
  const fingerprint=wayForPayEventFingerprint(args.event);
  const reservation=await args.reserve(fingerprint,args.event);
  if(reservation!=="acquired") return "duplicate";
  try {
    const canonical=await args.checkStatus(args.event.orderReference);
    if(!args.isCanonicalValid(canonical)) throw new Error("INVALID_WAYFORPAY_STATUS_SIGNATURE");
    await args.apply(args.event,canonical);
    await args.complete(fingerprint,canonical);
    return "processed";
  } catch(error) { await args.release(fingerprint); throw error; }
}
