import type { NextFunction, Request, Response } from 'express';
import { ApiError } from '../../utils/api-error.js';
import { AdminSession, AdminUser } from '../../modules/auth/index.js';
import { verifyAccessToken } from '../../services/security/jwt.service.js';
import { resolveWorkspace } from '../../modules/admin/tenant/tenant-context.js';
import { writeAuthAuditLog } from '../../modules/admin/auth/auth-audit.service.js';
import { roleHasTenantCapability, hasPlatformCapability, type PlatformCapability, type TenantCapability } from '../../modules/admin/authorization/capabilities.js';

function readBearerToken(request: Request): string {
  const authorization = request.header('authorization');
  if (!authorization) throw new ApiError(401, 'Authentication is required');
  const [scheme, token] = authorization.split(' ');
  if (scheme !== 'Bearer' || !token) throw new ApiError(401, 'Authentication is required');
  return token;
}

/**
 * Authenticates the bearer token and rebuilds every authorization fact from the database:
 * the platform role comes from admin_users.role, the workspace from admin_sessions.client_id and the tenant role from an
 * active admin_user_clients row. Nothing about roles or tenants is read from the token body or the request.
 */
export async function authenticateAdmin(request: Request, _response: Response, next: NextFunction): Promise<void> {
  try {
    const claims = verifyAccessToken(readBearerToken(request));
    const [adminUser, session] = await Promise.all([
      AdminUser.findByPk(claims.sub),
      AdminSession.findByPk(claims.session_id)
    ]);

    if (!adminUser || !session || String(session.adminUserId) !== String(adminUser.id) || session.revokedAt) {
      throw new ApiError(401, 'Authentication is required');
    }
    if (session.expiresAt <= new Date()) throw new ApiError(401, 'Authentication is required');
    if (adminUser.status !== 'active') throw new ApiError(403, 'Admin account is not active');

    request.authenticatedAdmin = {
      id: String(adminUser.id),
      name: adminUser.name,
      email: adminUser.email,
      role: adminUser.role,
      sessionId: String(session.id),
      passwordChangeRequired: adminUser.passwordChangedAt === null
    };

    request.tenantContext = undefined;
    request.workspaceRejection = undefined;
    const workspace = await resolveWorkspace(adminUser, session.clientId, String(session.id));
    if (workspace.ok) request.tenantContext = workspace.context;
    else request.workspaceRejection = workspace.reason;
    next();
  } catch (error) {
    next(error);
  }
}

export async function optionalAuthenticateAdmin(request: Request, response: Response, next: NextFunction): Promise<void> {
  if (!request.header('authorization')) {
    next();
    return;
  }
  await authenticateAdmin(request, response, next);
}

export function requireActiveAdmin(request: Request, _response: Response, next: NextFunction): void {
  if (!request.authenticatedAdmin) {
    next(new ApiError(401, 'Authentication is required'));
    return;
  }
  next();
}

async function deny(request: Request, required: string, status: number, message: string, code: string): Promise<ApiError> {
  try {
    await writeAuthAuditLog({
      action: 'AUTHZ_DENIED',
      adminUserId: request.authenticatedAdmin?.id ?? null,
      clientId: request.tenantContext?.clientId ?? null,
      requestId: request.requestId,
      ip: request.ip,
      userAgent: request.header('user-agent'),
      metadata: { required, code, method: request.method, route: request.baseUrl + (request.route?.path ?? '') }
    });
  } catch {
    // Auditing a denial must never turn a denial into an allow or a 500.
  }
  return new ApiError(status, message, undefined, undefined, { code });
}

function passwordGate(request: Request): ApiError | null {
  if (request.authenticatedAdmin?.passwordChangeRequired) {
    return new ApiError(403, 'Password change is required before continuing', undefined, undefined, { code: 'PASSWORD_CHANGE_REQUIRED' });
  }
  return null;
}

/** Platform-only operations. Only the platform Super Admin passes; no workspace is needed or consulted. */
export function requirePlatformCapability(capability: PlatformCapability) {
  return async (request: Request, _response: Response, next: NextFunction): Promise<void> => {
    const admin = request.authenticatedAdmin;
    if (!admin) return next(new ApiError(401, 'Authentication is required'));
    const gate = passwordGate(request);
    if (gate) return next(gate);
    if (!hasPlatformCapability(admin.role === 'super_admin' ? 'super_admin' : null, capability)) {
      return next(await deny(request, capability, 403, 'Insufficient permissions', 'PLATFORM_FORBIDDEN'));
    }
    next();
  };
}

/**
 * Tenant operations. Fails closed unless the session holds a database-verified, active workspace. The optional
 * X-Workspace-Id header (a client public id) lets a browser tab assert which workspace it believes is active; a
 * mismatch is rejected so a stale tab can never act on a workspace selected by another tab sharing the session.
 */
export function requireTenantContext(request: Request, _response: Response, next: NextFunction): void {
  if (!request.authenticatedAdmin) return next(new ApiError(401, 'Authentication is required'));
  const gate = passwordGate(request);
  if (gate) return next(gate);
  const context = request.tenantContext;
  if (!context) {
    const reason = request.workspaceRejection ?? 'no_workspace';
    return next(new ApiError(403, 'An active authorized workspace is required', undefined, undefined, { code: 'WORKSPACE_REQUIRED', reason }));
  }
  const asserted = request.header('x-workspace-id');
  if (asserted && asserted.toLowerCase() !== context.clientPublicId.toLowerCase()) {
    return next(new ApiError(409, 'The active workspace has changed', undefined, undefined, { code: 'WORKSPACE_MISMATCH', active_workspace: context.clientPublicId }));
  }
  next();
}

export function requireTenantCapability(capability: TenantCapability) {
  return async (request: Request, response: Response, next: NextFunction): Promise<void> => {
    requireTenantContext(request, response, (error?: unknown) => {
      if (error) return next(error);
      void (async () => {
        const context = request.tenantContext;
        if (!context || !roleHasTenantCapability(context.tenantRole, capability)) {
          return next(await deny(request, capability, 403, 'Insufficient permissions', 'TENANT_FORBIDDEN'));
        }
        next();
      })();
    });
  };
}

/** Legacy helper kept for the still-disabled routers. Global roles no longer grant anything: a tenant workspace is mandatory. */
export function requireRole(...allowedRoles: Array<'super_admin' | 'client_admin' | 'editor' | 'author' | 'viewer'>) {
  return (request: Request, response: Response, next: NextFunction): void => {
    requireTenantContext(request, response, (error?: unknown) => {
      if (error) return next(error);
      const role = request.tenantContext?.tenantRole;
      const effective = role === 'platform_super_admin' ? 'super_admin' : role;
      if (effective && (effective === 'super_admin' || effective === 'client_admin' || allowedRoles.includes(effective))) return next();
      next(new ApiError(403, 'Insufficient permissions'));
    });
  };
}
