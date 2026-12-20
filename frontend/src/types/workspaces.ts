export interface WorkspaceInput {
  name: string;
  slug: string;
  industry: string;
}

export type WorkspaceRole = "admin" | "operator" | "auditor";
export type MembershipRole = "owner" | WorkspaceRole;

export interface CompanyWorkspace extends WorkspaceInput {
  id: string;
  role: MembershipRole;
}

export interface WorkspaceInvitation {
  id: string;
  email: string;
  role: WorkspaceRole;
  expires_at: string;
}

export interface WorkspaceMember {
  id: string;
  name: string;
  email: string;
  role: MembershipRole;
}

export const workspaceRole = {
  owner: "admin",
  admin: "admin",
  operator: "operator",
  auditor: "fraud_auditor",
} as const;
