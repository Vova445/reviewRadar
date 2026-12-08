import { NextResponse } from "next/server";
import { authenticatedUser } from "../../../../server/d1-auth";
import { readyDatabase } from "../../../../server/d1";
import { requireWorkspaceMember } from "../../../../server/workspace-auth";
export const dynamic="force-dynamic";
export async function POST(request:Request){const auth=await authenticatedUser(request);if(!auth)return NextResponse.json({error:"unauthorized"},{status:401});const body=await request.json().catch(()=>null) as {workspaceId?:unknown}|null;if(typeof body?.workspaceId!=="string")return NextResponse.json({error:"invalid_input"},{status:400});const db=await readyDatabase(),member=await requireWorkspaceMember(auth.user.id,body.workspaceId,undefined,db);if(!member)return NextResponse.json({error:"workspace_not_found"},{status:404});const response=NextResponse.json({ok:true,workspaceId:member.workspaceId});response.cookies.set("rr_workspace",member.workspaceId,{httpOnly:true,secure:process.env.NODE_ENV==="production",sameSite:"lax",path:"/",maxAge:60*60*24*30});return response}
