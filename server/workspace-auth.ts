export const WorkspaceRole = { OWNER: "OWNER", ADMIN: "ADMIN", MEMBER: "MEMBER", VIEWER: "VIEWER" } as const;
export type WorkspaceRole = typeof WorkspaceRole[keyof typeof WorkspaceRole];
export type WorkspaceCapability="workspace:read"|"workspace:manage"|"members:manage"|"reviews:read"|"reviews:write"|"reports:read"|"integrations:manage"|"alerts:manage"|"insights:manage"|"billing:manage";
const ROLE_LEVEL: Record<WorkspaceRole, number> = { VIEWER: 0, MEMBER: 1, ADMIN: 2, OWNER: 3 };
const ROLE_GRANTS:Record<WorkspaceRole,ReadonlySet<WorkspaceCapability>>={
  OWNER:new Set(["workspace:read","workspace:manage","members:manage","reviews:read","reviews:write","reports:read","integrations:manage","alerts:manage","insights:manage","billing:manage"]),
  ADMIN:new Set(["workspace:read","members:manage","reviews:read","reviews:write","reports:read","integrations:manage","alerts:manage","insights:manage"]),
  MEMBER:new Set(["workspace:read","reviews:read","reviews:write","reports:read"]),
  VIEWER:new Set(["workspace:read","reviews:read","reports:read"]),
};
export function roleHasCapability(role:WorkspaceRole,capability:WorkspaceCapability){return ROLE_GRANTS[role]?.has(capability)??false}

export async function requireWorkspaceMember(userId: string, workspaceId: string | null, minRole: WorkspaceRole = WorkspaceRole.VIEWER, database?: D1Database) {
  const db = database ?? await (await import("./d1")).readyDatabase();
  const membership = workspaceId
    ? await db.prepare("SELECT workspace_id,role FROM workspace_members WHERE user_id=? AND workspace_id=? LIMIT 1").bind(userId,workspaceId).first<{workspace_id:string;role:string}>()
    : await db.prepare("SELECT workspace_id,role FROM workspace_members WHERE user_id=? LIMIT 1").bind(userId).first<{workspace_id:string;role:string}>();
  if (!membership) return null;
  const role = membership.role.trim().toUpperCase() as WorkspaceRole;
  if (!(role in ROLE_LEVEL) || ROLE_LEVEL[role] < ROLE_LEVEL[minRole]) return null;
  return { workspaceId: membership.workspace_id, role };
}

export async function requireWorkspaceCapability(userId:string,workspaceId:string|null,capability:WorkspaceCapability,database?:D1Database){const member=await requireWorkspaceMember(userId,workspaceId,WorkspaceRole.VIEWER,database);return member&&roleHasCapability(member.role,capability)?member:null}

export function requestedWorkspaceId(request: Request) {
  const header=request.headers.get("x-workspace-id")?.trim();if(header)return header;const cookie=request.headers.get("cookie")?.split(";").map(value=>value.trim()).find(value=>value.startsWith("rr_workspace="));if(!cookie)return null;try{return decodeURIComponent(cookie.slice("rr_workspace=".length))}catch{return null}
}
