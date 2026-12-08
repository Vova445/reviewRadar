import { NextResponse } from "next/server";
import { authenticatedUser } from "../../../../../server/d1-auth";
import { readyDatabase } from "../../../../../server/d1";
import { requireWorkspaceCapability, requestedWorkspaceId } from "../../../../../server/workspace-auth";
import { writeAuditEvent } from "../../../../../server/logger";
export const dynamic="force-dynamic";
export async function DELETE(request:Request,{params}:{params:Promise<{id:string}>}){const auth=await authenticatedUser(request);if(!auth)return NextResponse.json({error:"unauthorized"},{status:401});const db=await readyDatabase(),member=await requireWorkspaceCapability(auth.user.id,requestedWorkspaceId(request),"members:manage",db);if(!member)return NextResponse.json({error:"workspace_not_found"},{status:404});const{id}=await params,now=Date.now(),result=await db.prepare("UPDATE workspace_invites SET revoked_at=? WHERE id=? AND workspace_id=? AND accepted_at IS NULL AND revoked_at IS NULL").bind(now,id,member.workspaceId).run();if(result.meta.changes)await writeAuditEvent({type:"role_change",workspaceId:member.workspaceId,userId:auth.user.id,meta:{action:"invite_revoked",inviteId:id},request},db);return NextResponse.json({ok:true,changed:result.meta.changes})}
