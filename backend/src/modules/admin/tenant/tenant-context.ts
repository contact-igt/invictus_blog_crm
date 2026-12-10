import { AdminUserClient } from '../../../database/tables/admin-user-clients.table.js';
import { Client, type ClientStatus } from '../../../database/tables/clients.table.js';
import { initializeTenantModels } from '../../../database/models/index.js';
import { initializeTenantAssociations } from '../../../database/associations/index.js';
import type { AdminUser } from '../../auth/index.js';
import type { EffectiveTenantRole } from '../authorization/capabilities.js';

initializeTenantModels();
initializeTenantAssociations();

/** Server-verified tenant scope. Built ONLY from database state; never from request input. */
export interface TenantContext {
  adminUserId: string;
  clientId: string;
  clientPublicId: string;
  clientName: string;
  clientSlug: string;
  clientStatus: ClientStatus;
  tenantRole: EffectiveTenantRole;
  platformRole: 'super_admin' | null;
  membershipStatus: 'active' | 'platform_access';
  sessionId: string;
}

export type WorkspaceRejection = 'no_workspace' | 'client_missing' | 'client_inactive' | 'membership_inactive' | 'user_inactive';

export type WorkspaceResolution =
  | { ok: true; context: TenantContext }
  | { ok: false; reason: WorkspaceRejection };

/**
 * Re-validates, against the database, that `adminUser` may act inside `clientId`.
 * Called on every authenticated request so revoking a membership, deactivating a client or deactivating a
 * user takes effect immediately for tokens that were already issued.
 */
export async function resolveWorkspace(adminUser: Pick<AdminUser, 'id' | 'role' | 'status'>, clientId: string | null | undefined, sessionId: string): Promise<WorkspaceResolution> {
  if (!clientId) return { ok: false, reason: 'no_workspace' };
  if (adminUser.status !== 'active') return { ok: false, reason: 'user_inactive' };
  const client = await Client.findByPk(clientId);
  if (!client) return { ok: false, reason: 'client_missing' };
  if (client.status !== 'active') return { ok: false, reason: 'client_inactive' };

  const base = {
    adminUserId: String(adminUser.id),
    clientId: String(client.id),
    clientPublicId: client.publicId,
    clientName: client.clientName,
    clientSlug: client.clientSlug,
    clientStatus: client.status,
    sessionId
  };

  if (adminUser.role === 'super_admin') {
    return { ok: true, context: { ...base, tenantRole: 'platform_super_admin', platformRole: 'super_admin', membershipStatus: 'platform_access' } };
  }

  const membership = await AdminUserClient.findOne({ where: { adminUserId: String(adminUser.id), clientId: String(client.id) } });
  if (!membership || membership.status !== 'active') return { ok: false, reason: 'membership_inactive' };
  return { ok: true, context: { ...base, tenantRole: membership.role, platformRole: null, membershipStatus: 'active' } };
}

export function describeTenantContext(context: TenantContext) {
  return {
    client: { public_id: context.clientPublicId, name: context.clientName, slug: context.clientSlug, status: context.clientStatus },
    tenant_role: context.tenantRole,
    platform_role: context.platformRole,
    membership_status: context.membershipStatus,
    session_id: context.sessionId
  };
}
