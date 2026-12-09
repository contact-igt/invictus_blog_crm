import { Op, UniqueConstraintError, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database.js';
import { ApiError } from '../../utils/api-error.js';
import { AdminUserClient } from '../../database/tables/admin-user-clients.table.js';
import { Client, type ClientStatus } from '../../database/tables/clients.table.js';
import { SystemSetting } from '../../database/tables/system-settings.table.js';
import '../admin/tenant/tenant-context.js';
import { writeAuthAuditLog } from '../admin/auth/auth-audit.service.js';
import { clearWorkspaceForClient } from '../admin/auth/auth-session-lifecycle.service.js';
import type { AuthRequestContext } from '../admin/auth/auth.service.js';
import type { z } from 'zod';
import type { createClientSchema, listClientsQuerySchema, updateClientSchema } from './platform.validation.js';

export function serializeClient(client: Client) {
  return {
    public_id: client.publicId,
    client_name: client.clientName,
    client_slug: client.clientSlug,
    public_host: client.publicHost,
    status: client.status,
    created_at: client.createdAt,
    updated_at: client.updatedAt
  };
}

export const allowedStatusTransitions: Record<ClientStatus, readonly ClientStatus[]> = {
  pending: ['active', 'inactive'],
  active: ['inactive'],
  inactive: ['active']
};

export async function findClientByPublicId(publicId: string, transaction?: Transaction): Promise<Client> {
  const client = await Client.findOne({ where: { publicId }, transaction });
  if (!client) throw new ApiError(404, 'Client not found');
  return client;
}

async function assertNoCollision(input: { slug?: string; host?: string | null }, excludeId?: string, transaction?: Transaction) {
  const or: Array<Record<string, unknown>> = [];
  if (input.slug) or.push({ clientSlug: input.slug });
  if (input.host) or.push({ publicHost: input.host });
  if (or.length === 0) return;
  const existing = await Client.findOne({ where: { [Op.or]: or, ...(excludeId ? { id: { [Op.ne]: excludeId } } : {}) }, transaction });
  if (!existing) return;
  const errors = [];
  if (input.slug && existing.clientSlug === input.slug) errors.push({ field: 'client_slug', message: 'Client slug is already in use' });
  if (input.host && existing.publicHost === input.host) errors.push({ field: 'public_host', message: 'Public host is already in use' });
  throw new ApiError(409, 'Client slug or public host already exists', errors);
}

function translateUnique(error: unknown): never {
  if (error instanceof UniqueConstraintError) throw new ApiError(409, 'Client slug or public host already exists');
  throw error;
}

export function createPlatformClientsService() {
  return {
    async create(adminId: string, input: z.infer<typeof createClientSchema>, context: AuthRequestContext = {}) {
      try {
        return await sequelize.transaction(async (transaction) => {
          await assertNoCollision({ slug: input.client_slug, host: input.public_host ?? null }, undefined, transaction);
          const client = await Client.create({ clientName: input.client_name, clientSlug: input.client_slug, publicHost: input.public_host ?? null, status: input.initial_status }, { transaction });
          if (input.initial_settings.length > 0) {
            await SystemSetting.bulkCreate(input.initial_settings.map((setting) => ({
              clientId: String(client.id),
              settingKey: setting.setting_key,
              settingValue: setting.setting_value ?? null,
              settingGroup: setting.setting_group ?? 'general',
              isPublic: setting.is_public ?? false
            })), { transaction });
          }
          await writeAuthAuditLog({
            action: 'CLIENT_CREATED', adminUserId: adminId, clientId: String(client.id), entityType: 'client', entityId: String(client.id),
            requestId: context.requestId, ip: context.ip, userAgent: context.userAgent,
            metadata: { client_public_id: client.publicId, client_slug: client.clientSlug, status: client.status, initial_setting_keys: input.initial_settings.map((s) => s.setting_key) }
          }, transaction);
          return { client: serializeClient(client) };
        });
      } catch (error) {
        return translateUnique(error);
      }
    },

    async list(query: z.infer<typeof listClientsQuerySchema>) {
      const where: Record<string, unknown> = {};
      if (query.status) where.status = query.status;
      if (query.q) {
        const like = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
        where[Op.or as unknown as string] = [{ clientName: { [Op.like]: like } }, { clientSlug: { [Op.like]: like } }];
      }
      const { rows, count } = await Client.findAndCountAll({ where, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: query.limit, offset: (query.page - 1) * query.limit });
      return { clients: rows.map(serializeClient), pagination: { page: query.page, limit: query.limit, total: count } };
    },

    async get(publicId: string) {
      return { client: serializeClient(await findClientByPublicId(publicId)) };
    },

    async update(adminId: string, publicId: string, input: z.infer<typeof updateClientSchema>, context: AuthRequestContext = {}) {
      try {
        return await sequelize.transaction(async (transaction) => {
          const client = await Client.findOne({ where: { publicId }, transaction, lock: transaction.LOCK.UPDATE });
          if (!client) throw new ApiError(404, 'Client not found');
          if (input.public_host !== undefined) await assertNoCollision({ host: input.public_host }, String(client.id), transaction);
          const changed: string[] = [];
          if (input.client_name !== undefined && input.client_name !== client.clientName) { client.clientName = input.client_name; changed.push('client_name'); }
          if (input.public_host !== undefined && input.public_host !== client.publicHost) { client.publicHost = input.public_host; changed.push('public_host'); }
          if (changed.length > 0) {
            await client.save({ transaction });
            await writeAuthAuditLog({ action: 'CLIENT_UPDATED', adminUserId: adminId, clientId: String(client.id), entityType: 'client', entityId: String(client.id), requestId: context.requestId, ip: context.ip, userAgent: context.userAgent, metadata: { changed_fields: changed } }, transaction);
          }
          return { client: serializeClient(client) };
        });
      } catch (error) {
        return translateUnique(error);
      }
    },

    async setStatus(adminId: string, publicId: string, target: Exclude<ClientStatus, 'pending'>, context: AuthRequestContext = {}) {
      return sequelize.transaction(async (transaction) => {
        const client = await Client.findOne({ where: { publicId }, transaction, lock: transaction.LOCK.UPDATE });
        if (!client) throw new ApiError(404, 'Client not found');
        if (!allowedStatusTransitions[client.status as ClientStatus].includes(target)) {
          throw new ApiError(409, `Client cannot move from ${client.status} to ${target}`, undefined, undefined, { code: 'INVALID_STATUS_TRANSITION' });
        }
        const previous = client.status;
        await client.update({ status: target }, { transaction });
        // Live sessions drop the workspace now; per-request validation already rejects it for tokens issued earlier.
        const clearedSessions = target === 'inactive' ? await clearWorkspaceForClient(String(client.id), transaction) : 0;
        await writeAuthAuditLog({ action: 'CLIENT_STATUS_CHANGED', adminUserId: adminId, clientId: String(client.id), entityType: 'client', entityId: String(client.id), requestId: context.requestId, ip: context.ip, userAgent: context.userAgent, metadata: { from: previous, to: target, cleared_sessions: clearedSessions } }, transaction);
        return { client: serializeClient(client) };
      });
    },

    async summary(publicId: string) {
      const client = await findClientByPublicId(publicId);
      const clientId = String(client.id);
      const count = async (table: string) => {
        const [rows] = await sequelize.query(`SELECT COUNT(*) AS total FROM \`${table}\` WHERE client_id = :clientId`, { replacements: { clientId } }) as [Array<{ total: number | string }>, unknown];
        return Number(rows[0]?.total ?? 0);
      };
      const memberships = await AdminUserClient.findAll({ where: { clientId } });
      const byRole: Record<string, number> = { client_admin: 0, editor: 0, author: 0, viewer: 0 };
      for (const membership of memberships) if (membership.status === 'active') byRole[membership.role] = (byRole[membership.role] ?? 0) + 1;
      return {
        client: serializeClient(client),
        summary: {
          memberships: { active: memberships.filter((m) => m.status === 'active').length, inactive: memberships.filter((m) => m.status !== 'active').length, active_by_role: byRole },
          settings: await count('system_settings'),
          content: {
            blogs: await count('blogs'),
            media_assets: await count('media_assets'),
            custom_templates: await count('custom_templates'),
            newsletter_subscribers: await count('newsletter_subscribers'),
            newsletter_campaigns: await count('newsletter_campaigns')
          }
        }
      };
    }
  };
}
