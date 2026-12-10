import { Op, UniqueConstraintError, type Transaction } from 'sequelize';
import { randomBytes } from 'node:crypto';
import { sequelize } from '../../config/database.js';
import { isReservedClientSlug } from '../../utils/client-slug.js';
import { ApiError } from '../../utils/api-error.js';
import { AdminUserClient } from '../../database/tables/admin-user-clients.table.js';
import { Client, type ClientStatus } from '../../database/tables/clients.table.js';
import { SystemSetting } from '../../database/tables/system-settings.table.js';
import { AdminUser } from '../auth/index.js';
import { hashPassword } from '../../services/security/password.service.js';
import { neutralBrandDefaults } from '../settings/settings.definitions.js';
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

/** Lowercase ASCII slug (letters, digits, single hyphens) derived from a company name; 'client' when nothing usable remains. */
export function slugify(name: string): string {
  const base = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 55).replace(/-+$/, '');
  return base.length >= 2 ? base : 'client';
}

/** First free slug: base, base-2, base-3, ... Runs inside the creation transaction; the unique index remains the final arbiter. */
async function generateUniqueSlug(name: string, transaction: Transaction, randomSuffix = false): Promise<string> {
  const base = slugify(name);
  if (randomSuffix) return `${base}-${randomBytes(3).toString('hex')}`;
  const rows = await Client.findAll({ where: { clientSlug: { [Op.like]: `${base}%` } }, attributes: ['clientSlug'], transaction }); // base only contains [a-z0-9-], so no LIKE escaping is needed
  const taken = new Set(rows.map((row) => row.clientSlug));
  if (!taken.has(base) && !isReservedClientSlug(base)) return base;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${base}-${randomBytes(3).toString('hex')}`;
}

function translateUnique(error: unknown): never {
  if (error instanceof UniqueConstraintError) {
    if (error.errors.some((item) => item.path === 'email')) throw new ApiError(409, 'This email already has an account. Create the client and assign the existing user a membership.');
    throw new ApiError(409, 'Client slug or public host already exists');
  }
  throw error;
}

export function createPlatformClientsService() {
  return {
    async create(adminId: string, input: z.infer<typeof createClientSchema>, context: AuthRequestContext = {}) {
      const admin = input.administrator;
      const manual = admin?.password_method === 'manual';
      const secret = admin ? (admin.password_method === 'automatic' ? randomBytes(18).toString('base64url') : admin.password) : undefined;
      const passwordHash = secret ? await hashPassword(secret) : undefined;
      // Without an explicit slug it is generated from the company name; a rare unique-index race is retried with a random suffix.
      const attempts = input.client_slug ? 1 : 3;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        try {
          return await sequelize.transaction(async (transaction) => {
            const slug = input.client_slug ?? await generateUniqueSlug(input.client_name, transaction, attempt > 0);
            await assertNoCollision({ slug, host: input.public_host ?? null }, undefined, transaction);
            if (admin && await AdminUser.findOne({ where: { email: admin.email }, paranoid: false, transaction })) {
              throw new ApiError(409, 'This email already has an account. Create the client and assign the existing user a membership.', [{ field: 'administrator.email', message: 'Email is already registered' }]);
            }
            const client = await Client.create({ clientName: input.client_name, clientSlug: slug, publicHost: input.public_host ?? null, status: input.initial_status }, { transaction });
            const settings = [...input.initial_settings];
            for (const [key, value] of Object.entries(neutralBrandDefaults)) if (!settings.some((setting) => setting.setting_key === key)) settings.push({ setting_key: key, setting_value: value, setting_group: 'branding', is_public: true });
            if (input.website_url) {
              if (settings.some((setting) => setting.setting_key === 'website_url')) throw new ApiError(400, 'Website URL was supplied twice');
              settings.push({ setting_key: 'website_url', setting_value: input.website_url, setting_group: 'general', is_public: true });
            }
            if (settings.length > 0) {
              await SystemSetting.bulkCreate(settings.map((setting) => ({
                clientId: String(client.id),
                settingKey: setting.setting_key,
                settingValue: setting.setting_value ?? null,
                settingGroup: setting.setting_group ?? 'general',
                isPublic: setting.is_public ?? false
              })), { transaction });
            }
            if (admin && passwordHash) {
              // A password chosen by the Super Admin is usable immediately; only generated temporary passwords force a change.
              const user = await AdminUser.create({ name: admin.name, email: admin.email, passwordHash, role: 'viewer', status: 'active', lockedUntil: null, lastLoginAt: null, passwordChangedAt: manual ? new Date() : null }, { transaction });
              await AdminUserClient.create({ adminUserId: String(user.id), clientId: String(client.id), role: admin.role, status: 'active' }, { transaction });
              await writeAuthAuditLog({ action: 'ADMIN_USER_CREATED', adminUserId: adminId, clientId: null, entityType: 'admin_user', entityId: String(user.id), requestId: context.requestId, ip: context.ip, userAgent: context.userAgent, metadata: { onboarded_with_client: client.publicId } }, transaction);
              await writeAuthAuditLog({ action: 'MEMBERSHIP_ASSIGNED', adminUserId: adminId, clientId: String(client.id), entityType: 'admin_user', entityId: String(user.id), requestId: context.requestId, ip: context.ip, userAgent: context.userAgent, metadata: { target_admin_user_id: String(user.id), role: admin.role } }, transaction);
            }
            await writeAuthAuditLog({
              action: 'CLIENT_CREATED', adminUserId: adminId, clientId: String(client.id), entityType: 'client', entityId: String(client.id),
              requestId: context.requestId, ip: context.ip, userAgent: context.userAgent,
              metadata: { client_public_id: client.publicId, client_slug: client.clientSlug, status: client.status, initial_setting_keys: input.initial_settings.map((s) => s.setting_key) }
            }, transaction);
            // Manually entered passwords are never echoed; only a generated temporary password is returned (once).
            return { client: serializeClient(client), ...(admin ? { administrator: { name: admin.name, email: admin.email, role: admin.role, ...(!manual && secret ? { temporary_password: secret } : {}) } } : {}) };
          });
        } catch (error) {
          const slugRace = error instanceof UniqueConstraintError && !error.errors.some((item) => item.path === 'email');
          if (slugRace && !input.client_slug && attempt < attempts - 1) continue;
          return translateUnique(error);
        }
      }
      throw new ApiError(409, 'Could not generate a unique client slug');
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
