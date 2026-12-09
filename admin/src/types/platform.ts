export type ClientStatus = 'pending' | 'active' | 'inactive';
export type UserStatus = 'active' | 'inactive' | 'blocked';
export type MembershipRole = 'client_admin' | 'editor' | 'author' | 'viewer';
export type MembershipStatus = 'active' | 'inactive';

export const membershipRoles: readonly MembershipRole[] = ['client_admin', 'editor', 'author', 'viewer'];

export interface PlatformClient {
  public_id: string;
  client_name: string;
  client_slug: string;
  public_host: string | null;
  status: ClientStatus;
  created_at: string;
  updated_at: string;
}

export interface PlatformPagination { page: number; limit: number; total: number }

export interface ClientSummary {
  memberships: { active: number; inactive: number; active_by_role: Record<string, number> };
  settings: number;
  content: { blogs: number; media_assets: number; custom_templates: number; newsletter_subscribers: number; newsletter_campaigns: number };
}

export interface PlatformUser {
  id: string;
  name: string;
  email: string;
  platform_role: 'super_admin' | null;
  status: UserStatus;
  is_locked: boolean;
  password_change_required: boolean;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserMembership {
  client: { public_id: string; client_name: string; client_slug: string; status: ClientStatus };
  admin_user_id: string;
  role: MembershipRole;
  status: MembershipStatus;
  created_at: string;
  updated_at: string;
}

export interface ClientMembership {
  user: PlatformUser;
  role: MembershipRole;
  status: MembershipStatus;
  created_at: string;
  updated_at: string;
}

/** Returned once by user creation and password recovery. Never store it anywhere except transient component state. */
export interface TemporaryCredential {
  user: PlatformUser;
  temporary_password: string;
  temporary_password_notice?: string;
}

export interface ListQuery { page?: number; limit?: number; q?: string; status?: string; client_public_id?: string }
