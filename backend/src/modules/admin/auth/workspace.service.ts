import { Op } from 'sequelize';
import { ApiError } from '../../../utils/api-error.js';
import { AdminSession, AdminUser } from '../../auth/index.js';
import { AdminUserClient } from '../../../database/tables/admin-user-clients.table.js';
import { Client } from '../../../database/tables/clients.table.js';
import { resolveWorkspace, describeTenantContext } from '../tenant/tenant-context.js';
import { writeAuthAuditLog } from './auth-audit.service.js';
import type { AuthRequestContext, AuthenticatedAdmin } from './auth.service.js';

export type WorkspaceMode = 'platform' | 'selected' | 'selection_required' | 'no_access';

export interface WorkspaceSummary {
  public_id: string;
  name: string;
  slug: string;
  role: string;
}

const SUPER_ADMIN_LIST_LIMIT = 500;

async function listAuthorizedWorkspaces(adminUser: Pick<AdminUser, 'id' | 'role'>): Promise<WorkspaceSummary[]> {
  if (adminUser.role === 'super_admin') {
    const clients = await Client.findAll({ where: { status: 'active' }, order: [['clientName', 'ASC']], limit: SUPER_ADMIN_LIST_LIMIT });
    return clients.map((client) => ({ public_id: client.publicId, name: client.clientName, slug: client.clientSlug, role: 'platform_super_admin' }));
  }
  const memberships = await AdminUserClient.findAll({ where: { adminUserId: String(adminUser.id), status: 'active' } });
  if (memberships.length === 0) return [];
  const clients = await Client.findAll({ where: { id: { [Op.in]: memberships.map((m) => m.clientId) }, status: 'active' }, order: [['clientName', 'ASC']] });
  const roleByClient = new Map(memberships.map((m) => [String(m.clientId), m.role]));
  return clients.map((client) => ({ public_id: client.publicId, name: client.clientName, slug: client.clientSlug, role: roleByClient.get(String(client.id)) ?? 'viewer' }));
}

/** Decides which workspace a brand-new session starts in. Only a single unambiguous active membership is auto-selected. */
export async function pickInitialWorkspaceClientId(adminUser: Pick<AdminUser, 'id' | 'role'>): Promise<string | null> {
  if (adminUser.role === 'super_admin') return null;
  const workspaces = await listAuthorizedWorkspaces(adminUser);
  if (workspaces.length !== 1) return null;
  const client = await Client.findOne({ where: { publicId: workspaces[0]!.public_id } });
  return client ? String(client.id) : null;
}

/** Used by refresh: a stored workspace survives only if it is still authorized right now. */
export async function revalidateWorkspaceClientId(adminUser: Pick<AdminUser, 'id' | 'role' | 'status'>, clientId: string | null, sessionId: string): Promise<{ clientId: string | null; dropped: boolean }> {
  if (!clientId) return { clientId: null, dropped: false };
  const result = await resolveWorkspace(adminUser, clientId, sessionId);
  return result.ok ? { clientId, dropped: false } : { clientId: null, dropped: true };
}

export async function describeWorkspaceState(adminUser: Pick<AdminUser, 'id' | 'role' | 'status'>, session: Pick<AdminSession, 'id' | 'clientId'>) {
  const resolution = await resolveWorkspace(adminUser, session.clientId, String(session.id));
  const available = adminUser.role === 'super_admin' ? undefined : await listAuthorizedWorkspaces(adminUser);
  let mode: WorkspaceMode;
  if (resolution.ok) mode = 'selected';
  else if (adminUser.role === 'super_admin') mode = 'platform';
  else mode = (available?.length ?? 0) === 0 ? 'no_access' : 'selection_required';
  return {
    mode,
    active_workspace: resolution.ok ? describeTenantContext(resolution.context) : null,
    ...(available ? { available_workspaces: available } : {})
  };
}

export function createWorkspaceService() {
  return {
    async list(admin: AuthenticatedAdmin) {
      const adminUser = await AdminUser.findByPk(admin.id);
      if (!adminUser || adminUser.status !== 'active') throw new ApiError(401, 'Authentication is required');
      return { workspaces: await listAuthorizedWorkspaces(adminUser) };
    },

    async select(admin: AuthenticatedAdmin, clientPublicId: string, context: AuthRequestContext = {}) {
      const adminUser = await AdminUser.findByPk(admin.id);
      const session = await AdminSession.findByPk(admin.sessionId);
      if (!adminUser || !session || session.revokedAt || adminUser.status !== 'active') throw new ApiError(401, 'Authentication is required');
      if (admin.passwordChangeRequired) throw new ApiError(403, 'Password change is required before continuing', undefined, undefined, { code: 'PASSWORD_CHANGE_REQUIRED' });

      // Unknown, inactive and unauthorized workspaces are indistinguishable to the caller on purpose.
      const client = await Client.findOne({ where: { publicId: clientPublicId } });
      const resolution = client ? await resolveWorkspace(adminUser, String(client.id), String(session.id)) : null;
      if (!client || !resolution?.ok) {
        await writeAuthAuditLog({
          action: 'WORKSPACE_SELECTION_DENIED',
          adminUserId: admin.id,
          clientId: null,
          entityType: 'client',
          entityId: client ? String(client.id) : null,
          requestId: context.requestId,
          ip: context.ip,
          userAgent: context.userAgent,
          metadata: { reason: !client ? 'unknown_client' : resolution && !resolution.ok ? resolution.reason : 'unauthorized' }
        });
        throw new ApiError(403, 'The requested workspace is not available', undefined, undefined, { code: 'WORKSPACE_UNAVAILABLE' });
      }

      const previousClientId = session.clientId ? String(session.clientId) : null;
      if (previousClientId !== String(client.id)) await session.update({ clientId: String(client.id), lastUsedAt: new Date() });
      await writeAuthAuditLog({
        action: previousClientId && previousClientId !== String(client.id) ? 'WORKSPACE_SWITCHED' : 'WORKSPACE_SELECTED',
        adminUserId: admin.id,
        clientId: String(client.id),
        entityType: 'client',
        entityId: String(client.id),
        requestId: context.requestId,
        ip: context.ip,
        userAgent: context.userAgent,
        metadata: { session_id: String(session.id), previous_client_id: previousClientId, platform_access: adminUser.role === 'super_admin' }
      });
      return { workspace: await describeWorkspaceState(adminUser, { id: session.id, clientId: String(client.id) }) };
    },

    async clear(admin: AuthenticatedAdmin, context: AuthRequestContext = {}) {
      const adminUser = await AdminUser.findByPk(admin.id);
      const session = await AdminSession.findByPk(admin.sessionId);
      if (!adminUser || !session || session.revokedAt || adminUser.status !== 'active') throw new ApiError(401, 'Authentication is required');
      const previousClientId = session.clientId ? String(session.clientId) : null;
      if (previousClientId) {
        await session.update({ clientId: null });
        await writeAuthAuditLog({
          action: 'WORKSPACE_CLEARED',
          adminUserId: admin.id,
          clientId: previousClientId,
          entityType: 'client',
          entityId: previousClientId,
          requestId: context.requestId,
          ip: context.ip,
          userAgent: context.userAgent,
          metadata: { session_id: String(session.id) }
        });
      }
      return { workspace: await describeWorkspaceState(adminUser, { id: session.id, clientId: null }) };
    }
  };
}

export type WorkspaceService = ReturnType<typeof createWorkspaceService>;
