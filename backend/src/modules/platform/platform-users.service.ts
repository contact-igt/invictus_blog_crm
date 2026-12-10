import { randomBytes } from 'node:crypto';
import { Op, UniqueConstraintError, type Transaction } from 'sequelize';
import { sequelize } from '../../config/database.js';
import { ApiError } from '../../utils/api-error.js';
import { AdminUser } from '../auth/index.js';
import { AdminUserClient } from '../../database/tables/admin-user-clients.table.js';
import { Client } from '../../database/tables/clients.table.js';
import '../admin/tenant/tenant-context.js';
import { hashPassword } from '../../services/security/password.service.js';
import { writeAuthAuditLog } from '../admin/auth/auth-audit.service.js';
import { clearWorkspaceForUserClient, revokeAllSessionsForUser } from '../admin/auth/auth-session-lifecycle.service.js';
import type { AuthRequestContext } from '../admin/auth/auth.service.js';
import { findClientByPublicId } from './platform-clients.service.js';
import type { z } from 'zod';
import type { assignMembershipSchema, createUserSchema, listUsersQuerySchema, updateMembershipSchema, updateUserSchema } from './platform.validation.js';

/** Safe projection: no password hash, no failed-attempt counters, no tokens. */
export function serializeUser(user: AdminUser) {
  return {
    id: String(user.id),
    name: user.name,
    email: user.email,
    platform_role: user.role === 'super_admin' ? 'super_admin' : null,
    status: user.status,
    is_locked: Boolean(user.lockedUntil && user.lockedUntil > new Date()),
    password_change_required: user.passwordChangedAt === null,
    last_login_at: user.lastLoginAt,
    created_at: user.createdAt,
    updated_at: user.updatedAt
  };
}

function serializeMembership(membership: AdminUserClient, client: Client) {
  return {
    client: { public_id: client.publicId, client_name: client.clientName, client_slug: client.clientSlug, status: client.status },
    admin_user_id: String(membership.adminUserId),
    role: membership.role,
    status: membership.status,
    created_at: membership.createdAt,
    updated_at: membership.updatedAt
  };
}

async function findUser(id: string, transaction?: Transaction): Promise<AdminUser> {
  const user = await AdminUser.findByPk(id, { transaction });
  if (!user) throw new ApiError(404, 'Admin user not found');
  return user;
}

// Platform Super Admin accounts are provisioned only by the local setup command.
function assertTenantManagedUser(user: AdminUser): void {
  if (user.role === 'super_admin') {
    throw new ApiError(403, 'Platform Super Admin accounts cannot be managed through this API', undefined, undefined, { code: 'PLATFORM_ACCOUNT_PROTECTED' });
  }
}

function auditBase(adminId: string, context: AuthRequestContext) {
  return { adminUserId: adminId, requestId: context.requestId, ip: context.ip, userAgent: context.userAgent };
}

function generateTemporaryPassword(): string {
  return randomBytes(18).toString('base64url');
}

async function listMemberships(userId: string, transaction?: Transaction) {
  const memberships = await AdminUserClient.findAll({ where: { adminUserId: userId }, transaction });
  if (memberships.length === 0) return [];
  const clients = await Client.findAll({ where: { id: { [Op.in]: memberships.map((m) => m.clientId) } }, transaction });
  const byId = new Map(clients.map((c) => [String(c.id), c]));
  return memberships.flatMap((m) => {
    const client = byId.get(String(m.clientId));
    return client ? [serializeMembership(m, client)] : [];
  });
}

export function createPlatformUsersService() {
  return {
    async create(adminId: string, input: z.infer<typeof createUserSchema>, context: AuthRequestContext = {}) {
      const existing = await AdminUser.findOne({ where: { email: input.email }, paranoid: false });
      if (existing) {
        throw new ApiError(409, 'An identity with this email already exists. Assign a client membership to the existing user instead.', [{ field: 'email', message: 'Email is already registered' }], undefined, { code: 'IDENTITY_EXISTS', existing_admin_user_id: String(existing.id) });
      }
      const clients = await Promise.all(input.memberships.map(async (m) => ({ client: await findClientByPublicId(m.client_public_id), role: m.role })));
      // The password is shown exactly once. It is random, never stored in plaintext and never logged. The account is flagged
      // (password_changed_at = NULL) so it can do nothing except change its password until the owner has done so.
      // A password chosen by the Super Admin makes the account usable immediately and is never echoed back.
      const manual = input.password !== undefined;
      const temporaryPassword = manual ? undefined : generateTemporaryPassword();
      const passwordHash = await hashPassword(input.password ?? temporaryPassword!);
      try {
        return await sequelize.transaction(async (transaction) => {
          // Global role is a placeholder: authorization uses memberships only.
          const user = await AdminUser.create({ name: input.name, email: input.email, passwordHash, role: 'viewer', status: 'active', lockedUntil: null, lastLoginAt: null, passwordChangedAt: manual ? new Date() : null }, { transaction });
          await writeAuthAuditLog({ ...auditBase(adminId, context), action: 'ADMIN_USER_CREATED', clientId: null, entityType: 'admin_user', entityId: String(user.id), metadata: { target_admin_user_id: String(user.id), initial_membership_count: clients.length } }, transaction);
          for (const { client, role } of clients) {
            await AdminUserClient.create({ adminUserId: String(user.id), clientId: String(client.id), role, status: 'active' }, { transaction });
            await writeAuthAuditLog({ ...auditBase(adminId, context), action: 'MEMBERSHIP_ASSIGNED', clientId: String(client.id), entityType: 'admin_user', entityId: String(user.id), metadata: { target_admin_user_id: String(user.id), role } }, transaction);
          }
          return { user: serializeUser(user), memberships: await listMemberships(String(user.id), transaction), ...(temporaryPassword ? { temporary_password: temporaryPassword, temporary_password_notice: 'Shown once. The user must change it at first login.' } : {}) };
        });
      } catch (error) {
        if (error instanceof UniqueConstraintError) throw new ApiError(409, 'An identity with this email already exists', [{ field: 'email', message: 'Email is already registered' }]);
        throw error;
      }
    },

    async list(query: z.infer<typeof listUsersQuerySchema>) {
      const where: Record<string, unknown> = {};
      if (query.status) where.status = query.status;
      if (query.q) {
        const like = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
        where[Op.or as unknown as string] = [{ name: { [Op.like]: like } }, { email: { [Op.like]: like } }];
      }
      if (query.client_public_id) {
        const client = await findClientByPublicId(query.client_public_id);
        const members = await AdminUserClient.findAll({ where: { clientId: String(client.id) } });
        where.id = { [Op.in]: members.length ? members.map((m) => m.adminUserId) : [0] };
      }
      const { rows, count } = await AdminUser.findAndCountAll({ where, order: [['createdAt', 'DESC'], ['id', 'DESC']], limit: query.limit, offset: (query.page - 1) * query.limit });
      return { users: rows.map(serializeUser), pagination: { page: query.page, limit: query.limit, total: count } };
    },

    async get(id: string) {
      const user = await findUser(id);
      return { user: serializeUser(user), memberships: await listMemberships(String(user.id)) };
    },

    async update(adminId: string, id: string, input: z.infer<typeof updateUserSchema>, context: AuthRequestContext = {}) {
      try {
        return await sequelize.transaction(async (transaction) => {
          const user = await findUser(id, transaction);
          assertTenantManagedUser(user);
          const changed: string[] = [];
          if (input.email !== undefined && input.email !== user.email) {
            const taken = await AdminUser.findOne({ where: { email: input.email, id: { [Op.ne]: String(user.id) } }, paranoid: false, transaction });
            if (taken) throw new ApiError(409, 'An identity with this email already exists', [{ field: 'email', message: 'Email is already registered' }]);
            user.email = input.email; changed.push('email');
          }
          if (input.name !== undefined && input.name !== user.name) { user.name = input.name; changed.push('name'); }
          if (changed.length > 0) {
            await user.save({ transaction });
            // Changing the login email ends existing sessions.
            if (changed.includes('email')) await revokeAllSessionsForUser(String(user.id), transaction);
            await writeAuthAuditLog({ ...auditBase(adminId, context), action: 'ADMIN_USER_UPDATED', clientId: null, entityType: 'admin_user', entityId: String(user.id), metadata: { target_admin_user_id: String(user.id), changed_fields: changed } }, transaction);
          }
          return { user: serializeUser(user) };
        });
      } catch (error) {
        if (error instanceof UniqueConstraintError) throw new ApiError(409, 'An identity with this email already exists', [{ field: 'email', message: 'Email is already registered' }]);
        throw error;
      }
    },

    async setStatus(adminId: string, id: string, target: 'active' | 'inactive', context: AuthRequestContext = {}) {
      return sequelize.transaction(async (transaction) => {
        const user = await findUser(id, transaction);
        assertTenantManagedUser(user);
        if (String(user.id) === adminId) throw new ApiError(409, 'You cannot change the status of your own account');
        if (user.status === target) throw new ApiError(409, `Admin user is already ${target}`);
        const previous = user.status;
        await user.update(target === 'active' ? { status: 'active', failedLoginAttempts: 0, lockedUntil: null } : { status: 'inactive' }, { transaction });
        const revoked = target === 'inactive' ? await revokeAllSessionsForUser(String(user.id), transaction) : 0;
        await writeAuthAuditLog({ ...auditBase(adminId, context), action: 'ADMIN_USER_STATUS_CHANGED', clientId: null, entityType: 'admin_user', entityId: String(user.id), metadata: { target_admin_user_id: String(user.id), from: previous, to: target, revoked_sessions: revoked } }, transaction);
        return { user: serializeUser(user) };
      });
    },

    /**
     * Super Admin-controlled recovery for a client user. Only tenant-managed accounts that hold at least one membership can be
     * recovered (never a Super Admin, never the caller). The new password is random, shown once and only its hash is stored;
     * the account must change it before any normal access, and every existing session is revoked. No email is sent.
     */
    async recoverPassword(adminId: string, id: string, context: AuthRequestContext = {}) {
      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);
      return sequelize.transaction(async (transaction) => {
        const user = await AdminUser.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!user) throw new ApiError(404, 'Admin user not found');
        assertTenantManagedUser(user);
        if (String(user.id) === adminId) throw new ApiError(409, 'Use the normal password change for your own account');
        if (user.status === 'blocked') throw new ApiError(409, 'Blocked accounts cannot be recovered', undefined, undefined, { code: 'ACCOUNT_BLOCKED' });
        const memberships = await AdminUserClient.count({ where: { adminUserId: String(user.id) }, transaction });
        if (memberships === 0) throw new ApiError(409, 'Only client users with a client membership can be recovered', undefined, undefined, { code: 'NOT_A_CLIENT_USER' });
        await user.update({ passwordHash, passwordChangedAt: null, failedLoginAttempts: 0, lockedUntil: null }, { transaction });
        const revoked = await revokeAllSessionsForUser(String(user.id), transaction);
        await writeAuthAuditLog({ ...auditBase(adminId, context), action: 'ADMIN_USER_PASSWORD_RECOVERED', clientId: null, entityType: 'admin_user', entityId: String(user.id), metadata: { target_admin_user_id: String(user.id), revoked_sessions: revoked, password_change_required: true } }, transaction);
        return { user: serializeUser(user), temporary_password: temporaryPassword, temporary_password_notice: 'Shown once. The user must change it at first sign-in; all existing sessions were revoked.' };
      });
    },

    async listForUser(id: string) {
      await findUser(id);
      return { memberships: await listMemberships(id) };
    },

    async listForClient(clientPublicId: string) {
      const client = await findClientByPublicId(clientPublicId);
      const memberships = await AdminUserClient.findAll({ where: { clientId: String(client.id) } });
      const users = memberships.length ? await AdminUser.findAll({ where: { id: { [Op.in]: memberships.map((m) => m.adminUserId) } } }) : [];
      const byId = new Map(users.map((u) => [String(u.id), u]));
      return {
        client: { public_id: client.publicId, client_name: client.clientName, status: client.status },
        memberships: memberships.flatMap((m) => {
          const user = byId.get(String(m.adminUserId));
          return user ? [{ user: serializeUser(user), role: m.role, status: m.status, created_at: m.createdAt, updated_at: m.updatedAt }] : [];
        })
      };
    },

    async assign(adminId: string, id: string, input: z.infer<typeof assignMembershipSchema>, context: AuthRequestContext = {}) {
      return sequelize.transaction(async (transaction) => {
        const user = await findUser(id, transaction);
        assertTenantManagedUser(user);
        const client = await findClientByPublicId(input.client_public_id, transaction);
        const existing = await AdminUserClient.findOne({ where: { adminUserId: String(user.id), clientId: String(client.id) }, transaction, lock: transaction.LOCK.UPDATE });
        if (existing?.status === 'active') throw new ApiError(409, 'User already has an active membership for this client. Update the role instead.', undefined, undefined, { code: 'MEMBERSHIP_EXISTS' });
        let membership: AdminUserClient;
        if (existing) {
          await AdminUserClient.update({ role: input.role, status: 'active' }, { where: { adminUserId: String(user.id), clientId: String(client.id) }, transaction });
          membership = (await AdminUserClient.findOne({ where: { adminUserId: String(user.id), clientId: String(client.id) }, transaction }))!;
        } else {
          membership = await AdminUserClient.create({ adminUserId: String(user.id), clientId: String(client.id), role: input.role, status: 'active' }, { transaction });
        }
        await writeAuthAuditLog({ ...auditBase(adminId, context), action: 'MEMBERSHIP_ASSIGNED', clientId: String(client.id), entityType: 'admin_user', entityId: String(user.id), metadata: { target_admin_user_id: String(user.id), role: input.role, reactivated: Boolean(existing) } }, transaction);
        return { membership: serializeMembership(membership, client) };
      });
    },

    async updateMembership(adminId: string, id: string, clientPublicId: string, input: z.infer<typeof updateMembershipSchema>, context: AuthRequestContext = {}) {
      return sequelize.transaction(async (transaction) => {
        const user = await findUser(id, transaction);
        assertTenantManagedUser(user);
        const client = await findClientByPublicId(clientPublicId, transaction);
        const where = { adminUserId: String(user.id), clientId: String(client.id) };
        const membership = await AdminUserClient.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
        if (!membership) throw new ApiError(404, 'Membership not found');
        const previousRole = membership.role;
        const previousStatus = membership.status;
        const patch: { role?: typeof previousRole; status?: 'active' | 'inactive' } = {};
        if (input.role && input.role !== previousRole) patch.role = input.role;
        if (input.status && input.status !== previousStatus) patch.status = input.status;
        if (Object.keys(patch).length === 0) return { membership: serializeMembership(membership, client) };
        await AdminUserClient.update(patch, { where, transaction });
        if (patch.status === 'inactive') await clearWorkspaceForUserClient(String(user.id), String(client.id), transaction);
        const base = { ...auditBase(adminId, context), clientId: String(client.id), entityType: 'admin_user', entityId: String(user.id) };
        if (patch.role) await writeAuthAuditLog({ ...base, action: 'MEMBERSHIP_ROLE_UPDATED', metadata: { target_admin_user_id: String(user.id), from: previousRole, to: patch.role } }, transaction);
        if (patch.status) await writeAuthAuditLog({ ...base, action: patch.status === 'inactive' ? 'MEMBERSHIP_REVOKED' : 'MEMBERSHIP_ASSIGNED', metadata: { target_admin_user_id: String(user.id), role: patch.role ?? previousRole, via: 'status_update' } }, transaction);
        return { membership: serializeMembership((await AdminUserClient.findOne({ where, transaction }))!, client) };
      });
    },

    async revoke(adminId: string, id: string, clientPublicId: string, context: AuthRequestContext = {}) {
      return sequelize.transaction(async (transaction) => {
        const user = await findUser(id, transaction);
        assertTenantManagedUser(user);
        const client = await findClientByPublicId(clientPublicId, transaction);
        const where = { adminUserId: String(user.id), clientId: String(client.id) };
        const membership = await AdminUserClient.findOne({ where, transaction, lock: transaction.LOCK.UPDATE });
        if (!membership) throw new ApiError(404, 'Membership not found');
        if (membership.status === 'inactive') throw new ApiError(409, 'Membership is already revoked');
        await AdminUserClient.update({ status: 'inactive' }, { where, transaction });
        const cleared = await clearWorkspaceForUserClient(String(user.id), String(client.id), transaction);
        await writeAuthAuditLog({ ...auditBase(adminId, context), action: 'MEMBERSHIP_REVOKED', clientId: String(client.id), entityType: 'admin_user', entityId: String(user.id), metadata: { target_admin_user_id: String(user.id), role: membership.role, cleared_sessions: cleared } }, transaction);
        return { membership: serializeMembership((await AdminUserClient.findOne({ where, transaction }))!, client) };
      });
    }
  };
}
