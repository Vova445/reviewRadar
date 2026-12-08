import { NextResponse } from "next/server";
import { readyDatabase } from "../../../../server/d1";
import { digest } from "../../../../server/account-email";
export const dynamic="force-dynamic";
export async function GET(request:Request){const token=new URL(request.url).searchParams.get("token")||"";if(!/^[a-f0-9]{64}$/.test(token))return NextResponse.json({error:"invalid_or_expired_token"},{status:400});const db=await readyDatabase(),now=Date.now(),hash=await digest(token);const result=await db.prepare("UPDATE notification_channels SET verified_at=?,verification_hash=NULL,verification_expires_at=NULL,updated_at=? WHERE verification_hash=? AND verification_expires_at>? AND type='email' AND verified_at IS NULL").bind(now,now,hash,now).run();return NextResponse.json({verified:result.meta.changes>0},{status:result.meta.changes?200:410});}
