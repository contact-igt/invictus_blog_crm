import { randomUUID } from 'node:crypto';
import { Op } from 'sequelize';
import { sequelize } from '../../../config/database.js';
import { env } from '../../../config/environment.js';
import { ApiError } from '../../../utils/api-error.js';
import { AdminSession, AdminUser, type AdminUserRole } from '../../auth/index.js';
import { hashPassword, verifyPassword } from '../../../services/security/password.service.js';
import { signAccessToken } from '../../../services/security/jwt.service.js';
import { generateRefreshToken, getRefreshTokenExpiry, hashRefreshToken } from '../../../services/security/refresh-token.service.js';
import { hashRequestValue, writeAuthAuditLog, type AuditContext } from './auth-audit.service.js';
import { enforceMaxActiveSessionFamilies, revokeSessionFamily } from './auth-session-lifecycle.service.js';
import type { ChangePasswordInput, LoginInput, RefreshInput } from './auth.validation.js';
import { describeWorkspaceState, pickInitialWorkspaceClientId, revalidateWorkspaceClientId } from './workspace.service.js';

export interface AuthRequestContext {
  requestId?: string;
  ip?: string;
  userAgent?: string;
}

export interface AuthenticatedAdmin {
  id: string;
  name: string;
  email: string;
  /** Platform role only. Tenant roles come from memberships and are never encoded here. */
  role: AdminUserRole;
  sessionId: string;
  passwordChangeRequired: boolean;
}

interface TokenPairInput {
  adminUser: AdminUser;
  session: AdminSession;
  refreshToken: string;
  workspace: Awaited<ReturnType<typeof describeWorkspaceState>>;
}

function toSafeAdmin(adminUser: AdminUser, sessionId: string): AuthenticatedAdmin {
  return {
    id: String(adminUser.id),
    name: adminUser.name,
    email: adminUser.email,
    role: adminUser.role,
    sessionId,
    passwordChangeRequired: adminUser.passwordChangedAt === null
  };
}

/**
 * How long a just-rotated refresh token is still honoured. A browser can legitimately present the previous token again
 * right after a rotation (page reloaded while the refresh was in flight, two tabs, a lost response). Within this window the
 * request continues from the successor session instead of being treated as token theft.
 */
export const REFRESH_ROTATION_GRACE_MS = 30_000;

export type PresentedRefreshState = 'active' | 'grace' | 'revoked';

export function classifyPresentedRefreshSession(
  presented: { revokedAt: Date | null; replacedBySessionId: unknown },
  successor: { revokedAt: Date | null; expiresAt: Date } | null,
  now: Date
): PresentedRefreshState {
  if (!presented.revokedAt) return 'active';
  const rotatedRecently = Boolean(presented.replacedBySessionId) && now.getTime() - presented.revokedAt.getTime() <= REFRESH_ROTATION_GRACE_MS;
  const successorUsable = Boolean(successor) && !successor!.revokedAt && successor!.expiresAt > now;
  return rotatedRecently && successorUsable ? 'grace' : 'revoked';
}

function buildTokenResponse(input: TokenPairInput) {
  const admin = toSafeAdmin(input.adminUser, String(input.session.id));
  return {
    admin,
    access_token: signAccessToken({
      sub: admin.id,
      role: admin.role,
      session_id: admin.sessionId,
      token_type: 'access'
    }),
    refresh_token: input.refreshToken,
    token_type: 'Bearer' as const,
    workspace: input.workspace
  };
}

function withoutRefreshToken(tokenResponse: ReturnType<typeof buildTokenResponse>) {
  return {
    admin: tokenResponse.admin,
    access_token: tokenResponse.access_token,
    token_type: tokenResponse.token_type,
    workspace: tokenResponse.workspace
  };
}

function isLocked(adminUser: AdminUser, now = new Date()): boolean {
  return Boolean(adminUser.lockedUntil && adminUser.lockedUntil > now);
}

async function audit(action: AuditContext['action'], context: AuthRequestContext, adminUserId?: string | null, metadata?: Record<string, unknown>, clientId?: string | null) {
  await writeAuthAuditLog({
    action,
    adminUserId: adminUserId ?? null,
    clientId: clientId ?? null,
    requestId: context.requestId,
    ip: context.ip,
    userAgent: context.userAgent,
    metadata
  });
}

export function createAuthService() {
  return {
    async login(input: LoginInput, context: AuthRequestContext = {}) {
      const adminUser = await AdminUser.findOne({ where: { email: input.email } });
      if (!adminUser) {
        await audit('AUTH_LOGIN_FAILED', context, null, { reason: 'unknown_email' });
        throw new ApiError(401, 'Invalid email or password');
      }

      if (adminUser.status === 'inactive') {
        await audit('AUTH_LOGIN_FAILED', context, String(adminUser.id), { reason: 'inactive' });
        throw new ApiError(403, 'Admin account is inactive');
      }
      if (adminUser.status === 'blocked') {
        await audit('AUTH_LOGIN_FAILED', context, String(adminUser.id), { reason: 'blocked' });
        throw new ApiError(403, 'Admin account is blocked');
      }
      if (isLocked(adminUser)) {
        await audit('AUTH_LOGIN_FAILED', context, String(adminUser.id), { reason: 'locked' });
        throw new ApiError(423, 'Admin account is temporarily locked');
      }

      const validPassword = await verifyPassword(input.password, adminUser.passwordHash);
      if (!validPassword) {
        const failedAttempts = adminUser.failedLoginAttempts + 1;
        const lockedUntil = failedAttempts >= env.AUTH_MAX_FAILED_ATTEMPTS
          ? new Date(Date.now() + env.AUTH_LOCK_MINUTES * 60 * 1000)
          : null;
        await adminUser.update({ failedLoginAttempts: failedAttempts, lockedUntil });
        await audit('AUTH_LOGIN_FAILED', context, String(adminUser.id), { reason: 'invalid_password' });
        if (lockedUntil) await audit('AUTH_ACCOUNT_LOCKED', context, String(adminUser.id));
        throw new ApiError(401, 'Invalid email or password');
      }

      const refreshToken = generateRefreshToken();
      const sessionFamilyId = randomUUID();
      const initialClientId = await pickInitialWorkspaceClientId(adminUser);
      const session = await AdminSession.create({
        adminUserId: adminUser.id,
        clientId: initialClientId,
        sessionFamilyId,
        refreshTokenHash: hashRefreshToken(refreshToken),
        expiresAt: getRefreshTokenExpiry(env.REFRESH_TOKEN_EXPIRES_IN_DAYS),
        revokedAt: null,
        replacedBySessionId: null,
        parentSessionId: null,
        ipHash: hashRequestValue(context.ip),
        userAgent: context.userAgent?.slice(0, 500) ?? null,
        lastUsedAt: new Date()
      });
      await adminUser.update({ failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() });
      const revokedSessionCount = await enforceMaxActiveSessionFamilies(String(adminUser.id), session);
      await audit('AUTH_LOGIN_SUCCESS', context, String(adminUser.id), { session_id: String(session.id), session_family_id: sessionFamilyId, revoked_session_count: revokedSessionCount }, initialClientId);
      return buildTokenResponse({ adminUser, session, refreshToken, workspace: await describeWorkspaceState(adminUser, session) });
    },

    async refresh(input: RefreshInput, context: AuthRequestContext = {}) {
      if (!input.refresh_token) throw new ApiError(401, 'Refresh token is required');
      const tokenHash = hashRefreshToken(input.refresh_token);

      // Rotation is serialised on the presented session row. Two requests carrying the same cookie (two tabs, a reload that
      // interrupted an earlier refresh, a retry after a lost response) therefore never both rotate it independently.
      const outcome = await sequelize.transaction(async (transaction) => {
        const presented = await AdminSession.findOne({ where: { refreshTokenHash: tokenHash }, transaction, lock: transaction.LOCK.UPDATE });
        if (!presented) return { kind: 'missing' as const };

        let current = presented;
        let graceReuse = false;
        const now = new Date();
        let successor: AdminSession | null = null;
        if (presented.revokedAt && presented.replacedBySessionId) {
          successor = await AdminSession.findOne({ where: { id: presented.replacedBySessionId }, transaction, lock: transaction.LOCK.UPDATE });
        }
        const state = classifyPresentedRefreshSession(presented, successor, now);
        if (state === 'revoked') return { kind: 'revoked' as const, session: presented };
        if (state === 'grace') {
          current = successor!;
          graceReuse = true;
        }
        if (current.expiresAt <= now) {
          await current.update({ revokedAt: now }, { transaction });
          return { kind: 'expired' as const, session: current };
        }
        const adminUser = await AdminUser.findByPk(current.adminUserId, { transaction });
        if (!adminUser || adminUser.status !== 'active') return { kind: 'inactive' as const, session: current };

        // A refresh can only carry a workspace forward if it is still authorized right now.
        const workspaceCheck = await revalidateWorkspaceClientId(adminUser, current.clientId ? String(current.clientId) : null, String(current.id));
        const refreshToken = generateRefreshToken();
        const sessionFamilyId = current.sessionFamilyId ?? randomUUID();
        const replacement = await AdminSession.create({
          adminUserId: current.adminUserId,
          clientId: workspaceCheck.clientId,
          sessionFamilyId,
          refreshTokenHash: hashRefreshToken(refreshToken),
          expiresAt: getRefreshTokenExpiry(env.REFRESH_TOKEN_EXPIRES_IN_DAYS),
          revokedAt: null,
          replacedBySessionId: null,
          parentSessionId: current.id,
          ipHash: hashRequestValue(context.ip) ?? current.ipHash,
          userAgent: context.userAgent?.slice(0, 500) ?? current.userAgent,
          lastUsedAt: new Date()
        }, { transaction });
        await current.update({ revokedAt: now, replacedBySessionId: replacement.id, lastUsedAt: now }, { transaction });
        return { kind: 'rotated' as const, current, adminUser, workspaceCheck, refreshToken, sessionFamilyId, replacement, graceReuse };
      });

      if (outcome.kind === 'missing') {
        await audit('AUTH_REFRESH_REJECTED', context, null, { reason: 'missing_session' });
        throw new ApiError(401, 'Refresh token is invalid');
      }
      if (outcome.kind === 'revoked') {
        // Re-presenting a rotated token outside the grace window is treated as possible theft: end the whole family.
        await revokeSessionFamily(outcome.session);
        await audit('AUTH_REFRESH_REJECTED', context, String(outcome.session.adminUserId), { reason: 'revoked_session', suspected_reuse: true });
        throw new ApiError(401, 'Refresh token has been revoked');
      }
      if (outcome.kind === 'expired') {
        await audit('AUTH_REFRESH_REJECTED', context, String(outcome.session.adminUserId), { reason: 'expired_session' });
        throw new ApiError(401, 'Refresh token has expired');
      }
      if (outcome.kind === 'inactive') {
        await audit('AUTH_REFRESH_REJECTED', context, String(outcome.session.adminUserId), { reason: 'inactive_admin' });
        throw new ApiError(403, 'Admin account is not active');
      }

      const { current, adminUser, workspaceCheck, refreshToken, sessionFamilyId, replacement, graceReuse } = outcome;
      if (workspaceCheck.dropped) {
        await audit('AUTH_WORKSPACE_REVALIDATION_FAILED', context, String(current.adminUserId), { previous_client_id: String(current.clientId) }, String(current.clientId));
      }
      await audit('AUTH_REFRESH_SUCCESS', context, String(current.adminUserId), { session_id: String(replacement.id), session_family_id: sessionFamilyId, parent_session_id: String(current.id), grace_reuse: graceReuse }, workspaceCheck.clientId);
      return buildTokenResponse({ adminUser, session: replacement, refreshToken, workspace: await describeWorkspaceState(adminUser, replacement) });
    },

    async logout(sessionId: string, context: AuthRequestContext = {}) {
      const session = await AdminSession.findByPk(sessionId);
      if (session && !session.revokedAt) await revokeSessionFamily(session);
      await audit('AUTH_LOGOUT', context, session?.adminUserId ? String(session.adminUserId) : null, { session_id: sessionId });
      return { logged_out: true as const };
    },


    async logoutByRefreshToken(refreshToken: string | undefined, context: AuthRequestContext = {}) {
      if (!refreshToken) return { logged_out: true as const };
      const tokenHash = hashRefreshToken(refreshToken);
      const session = await AdminSession.findOne({ where: { refreshTokenHash: tokenHash } });
      if (session && !session.revokedAt) await revokeSessionFamily(session);
      await audit('AUTH_LOGOUT', context, session?.adminUserId ? String(session.adminUserId) : null, {
        session_id: session?.id ? String(session.id) : null,
        source: 'refresh_cookie'
      });
      return { logged_out: true as const };
    },
    async getCurrentAdmin(admin: AuthenticatedAdmin) {
      const adminUser = await AdminUser.findByPk(admin.id);
      if (!adminUser || adminUser.status !== 'active') throw new ApiError(401, 'Authentication is required');
      const session = await AdminSession.findByPk(admin.sessionId);
      return {
        workspace: await describeWorkspaceState(adminUser, { id: admin.sessionId, clientId: session?.clientId ? String(session.clientId) : null }),
        admin: {
          id: String(adminUser.id),
          name: adminUser.name,
          email: adminUser.email,
          role: adminUser.role,
          status: adminUser.status,
          password_change_required: adminUser.passwordChangedAt === null,
          last_login_at: adminUser.lastLoginAt,
          created_at: adminUser.createdAt
        }
      };
    },

    async changePassword(admin: AuthenticatedAdmin, input: ChangePasswordInput, context: AuthRequestContext = {}) {
      const adminUser = await AdminUser.findByPk(admin.id);
      if (!adminUser || adminUser.status !== 'active') throw new ApiError(401, 'Authentication is required');
      const validPassword = await verifyPassword(input.current_password, adminUser.passwordHash);
      if (!validPassword) throw new ApiError(401, 'Current password is invalid');

      await adminUser.update({ passwordHash: await hashPassword(input.new_password), passwordChangedAt: new Date() });
      await AdminSession.update({ revokedAt: new Date() }, { where: { adminUserId: admin.id, revokedAt: { [Op.is]: null } } });
      await audit('AUTH_PASSWORD_CHANGED', context, admin.id);
      return { password_changed: true as const };
    }
  };
}

export { withoutRefreshToken };
export type AuthService = ReturnType<typeof createAuthService>;







