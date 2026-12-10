/** Platform role from the backend (admin_users.role). Tenant roles come only from the verified workspace context. */
export type PlatformRole = 'super_admin' | 'editor' | 'author' | 'viewer';
export type TenantRole = 'client_admin' | 'editor' | 'author' | 'viewer';
/** Effective role used by the UI: the verified tenant role inside a workspace, otherwise the platform role. */
export type AdminRole = 'super_admin' | 'client_admin' | 'editor' | 'author' | 'viewer';
export type AdminStatus = 'active' | 'inactive' | 'blocked';

export interface AuthenticatedAdmin {
  id: string;
  name: string;
  email: string;
  role: AdminRole;
  /** Platform role as issued by the backend; never changes with the workspace. */
  platformRole?: PlatformRole;
  status?: AdminStatus;
  passwordChangeRequired?: boolean;
  last_login_at?: string | null;
  created_at?: string;
}

/** Raw admin payload. Login/refresh use camelCase `passwordChangeRequired`; /auth/me uses snake_case. */
export interface BackendAdmin {
  id: string;
  name: string;
  email: string;
  role: PlatformRole;
  status?: AdminStatus;
  passwordChangeRequired?: boolean;
  password_change_required?: boolean;
  last_login_at?: string | null;
  created_at?: string;
}

export type WorkspaceMode = 'platform' | 'selected' | 'selection_required' | 'no_access';

export interface WorkspaceSummary {
  public_id: string;
  name: string;
  slug: string;
  role: string;
}

export interface ActiveWorkspace {
  client: { public_id: string; name: string; slug: string; status: string };
  tenant_role: string;
  platform_role: string | null;
  membership_status: string | null;
  session_id: string;
}

export interface WorkspaceState {
  mode: WorkspaceMode;
  active_workspace: ActiveWorkspace | null;
  available_workspaces?: WorkspaceSummary[];
}

export interface WorkspaceContext extends ActiveWorkspace {
  capabilities: string[];
}

export interface AuthTokenResponse {
  admin: BackendAdmin;
  access_token: string;
  token_type: 'Bearer';
  workspace?: WorkspaceState;
}

export interface AuthMeResponse {
  admin: BackendAdmin;
  workspace?: WorkspaceState;
}

export interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
  request_id?: string;
}

/** 'unavailable': the session could not be checked (network/server problem). The session is NOT considered ended. */
export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable';
