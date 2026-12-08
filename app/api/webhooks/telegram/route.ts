import { NextResponse } from "next/server";
import { readyDatabase } from "../../../../server/d1";
import { verifyTelegramStart } from "../../../../server/alert-delivery";
export const dynamic="force-dynamic";
export async function POST(request:Request){const secret=process.env.TELEGRAM_WEBHOOK_SECRET;if(!secret||request.headers.get("x-telegram-bot-api-secret-token")!==secret)return NextResponse.json({error:"invalid_signature"},{status:401});const body=await request.json().catch(()=>null) as {message?:{text?:string;chat?:{id?:number|string}}}|null;const text=body?.message?.text||"",chat=body?.message?.chat?.id;if(typeof chat!=="number"&&typeof chat!=="string")return NextResponse.json({ok:true});const match=text.match(/^\/start\s+([a-f0-9]{64})$/);if(match)await verifyTelegramStart(await readyDatabase(),match[1],String(chat));return NextResponse.json({ok:true});}
