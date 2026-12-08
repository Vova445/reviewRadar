import { roleHasCapability, type WorkspaceCapability, type WorkspaceRole } from "../workspace-auth";
export type { WorkspaceCapability } from "../workspace-auth";

export async function requireWorkspaceCapability(args: { userId: string; workspaceId: string; capability: WorkspaceCapability; membership: { findRole(userId: string, workspaceId: string): Promise<WorkspaceRole | null> } }): Promise<WorkspaceRole> {
  const role = await args.membership.findRole(args.userId, args.workspaceId);
  if (!role || !roleHasCapability(role,args.capability)) throw new Error("WORKSPACE_ACCESS_DENIED");
  return role;
}
