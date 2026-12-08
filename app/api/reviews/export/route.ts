import { authenticatedUser } from "../../../../server/d1-auth";
import { readyDatabase } from "../../../../server/d1";
import { writeAuditEvent } from "../../../../server/logger";
import { csvRow, REVIEW_EXPORT_COLUMNS } from "../../../../server/csv-export";
import { exportRowLimit } from "../../../../server/entitlements";
import { requireWorkspaceMember, requestedWorkspaceId } from "../../../../server/workspace-auth";

export const dynamic = "force-dynamic";
export const runtime = "edge";

type ExportRow={id:string;location_name:string;source:string;rating:number;review_created_at:number;author_name:string|null;comment:string|null;reply_text:string|null;sentiment:string|null;sentiment_score:number|null;ai_summary:string|null};
const PAGE_SIZE=500;

export async function GET(request:Request){
  const auth=await authenticatedUser(request);
  if(!auth)return Response.json({error:"unauthorized"},{status:401});
  const db=await readyDatabase(),member=await requireWorkspaceMember(auth.user.id,requestedWorkspaceId(request),undefined,db);
  if(!member)return Response.json({error:"workspace_not_found"},{status:404});
  const now=Date.now(),policy=await exportRowLimit(db,member.workspaceId,now);
  const totalRow=await db.prepare("SELECT COUNT(*) count FROM reviews r WHERE r.workspace_id=? AND r.retention_until>?").bind(member.workspaceId,now).first<{count:number}>();
  const rowCount=Math.min(Math.max(0,Number(totalRow?.count??0)),policy.limit);
  await writeAuditEvent({type:"export",workspaceId:member.workspaceId,userId:auth.user.id,meta:{resource:"reviews_csv",count:rowCount},request},db);
  const encoder=new TextEncoder();let emitted=0,lastAt:number|null=null,lastId:string|null=null,finished=false;
  const body=new ReadableStream<Uint8Array>({
    start(controller){controller.enqueue(encoder.encode(csvRow(REVIEW_EXPORT_COLUMNS)))},
    async pull(controller){
      if(finished){controller.close();return}
      if(emitted>=rowCount){finished=true;controller.close();return}
      try{
        const take=Math.min(PAGE_SIZE,rowCount-emitted),cursor=lastAt===null?"":" AND (r.review_created_at<? OR (r.review_created_at=? AND r.id<?))";
        const bindings:(string|number)[]=[member.workspaceId,now];if(lastAt!==null)bindings.push(lastAt,lastAt,lastId!);bindings.push(take);
        const page=await db.prepare(`SELECT r.id,l.name location_name,r.source,r.rating,r.review_created_at,c.author_name,c.comment,c.reply_text,a.sentiment,a.sentiment_score,a.ai_summary FROM reviews r JOIN locations l ON l.id=r.location_id AND l.workspace_id=r.workspace_id LEFT JOIN review_source_content c ON c.review_id=r.id LEFT JOIN review_analyses a ON a.review_id=r.id WHERE r.workspace_id=? AND r.retention_until>?${cursor} ORDER BY r.review_created_at DESC,r.id DESC LIMIT ?`).bind(...bindings).all<ExportRow>();
        if(!page.results.length){finished=true;controller.close();return}
        const chunk=page.results.map(row=>csvRow([row.id,row.location_name,row.source,row.rating,new Date(row.review_created_at).toISOString(),row.author_name,row.comment,row.reply_text,row.sentiment,row.sentiment_score,row.ai_summary])).join("");
        const tail=page.results.at(-1)!;lastAt=tail.review_created_at;lastId=tail.id;emitted+=page.results.length;controller.enqueue(encoder.encode(chunk));
        if(emitted>=rowCount)finished=true;
      }catch(error){finished=true;controller.error(error)}
    }
  });
  const filename=`reviewradar-reviews-${new Date(now).toISOString().slice(0,10)}.csv`;
  return new Response(body,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="${filename}"`,"Cache-Control":"no-store","X-Export-Row-Limit":String(policy.limit),"X-Export-Rows":String(rowCount)}});
}
