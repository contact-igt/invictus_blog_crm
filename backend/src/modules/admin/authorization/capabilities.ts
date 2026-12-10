import type { ClientMembershipRole } from '../../../database/tables/admin-user-clients.table.js';

/**
 * Capability matrix. The ONLY roles that grant anything are:
 *  - the platform role `super_admin` (admin_users.role), and
 *  - a tenant role from an ACTIVE admin_user_clients membership for the ACTIVE workspace.
 * The legacy global editor/author/viewer values in admin_users.role are ignored for authorization.
 */
export const platformCapabilities = [
  'platform:clients:read',
  'platform:clients:manage',
  'platform:users:read',
  'platform:users:manage',
  'platform:memberships:manage'
] as const;
export type PlatformCapability = (typeof platformCapabilities)[number];

export const tenantCapabilities = [
  'workspace:read',
  'settings:read',
  'settings:manage',
  'blog:read',
  'blog:create',
  'blog:update', // Phase 3 must additionally restrict authors to their own drafts
  'blog:publish',
  'blog:delete',
  'media:read',
  'media:upload',
  'media:manage',
  'template:read',
  'template:create', // authors may create and edit their own templates
  'template:manage',
  'template:delete', // permanent deletion
  'newsletter:read',
  'newsletter:manage',
  'newsletter:send', // queue/resume/retry campaigns and send test emails
  'newsletter:export' // subscriber CSV export
] as const;
export type TenantCapability = (typeof tenantCapabilities)[number];

export type EffectiveTenantRole = ClientMembershipRole | 'platform_super_admin';

const viewer: readonly TenantCapability[] = ['workspace:read', 'settings:read', 'blog:read', 'media:read', 'template:read', 'newsletter:read'];
const author: readonly TenantCapability[] = [...viewer, 'blog:create', 'blog:update', 'media:upload', 'template:create'];
const editor: readonly TenantCapability[] = [...author, 'blog:publish', 'blog:delete', 'media:manage', 'template:manage', 'newsletter:manage', 'newsletter:send', 'newsletter:export'];

export const tenantRoleCapabilities: Record<EffectiveTenantRole, ReadonlySet<TenantCapability>> = {
  viewer: new Set(viewer),
  author: new Set(author),
  editor: new Set(editor),
  client_admin: new Set(tenantCapabilities),
  // A Super Admin inside an explicitly selected workspace holds every tenant capability.
  platform_super_admin: new Set(tenantCapabilities)
};

export function roleHasTenantCapability(role: EffectiveTenantRole, capability: TenantCapability): boolean {
  return tenantRoleCapabilities[role]?.has(capability) ?? false;
}

// Platform capabilities belong exclusively to the Super Admin; no tenant role has any.
export function hasPlatformCapability(platformRole: 'super_admin' | null | undefined, _capability: PlatformCapability): boolean {
  return platformRole === 'super_admin';
}
