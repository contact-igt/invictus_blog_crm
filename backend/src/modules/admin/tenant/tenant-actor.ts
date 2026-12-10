import type { Request } from 'express';
import { ApiError } from '../../../utils/api-error.js';

export type TenantActorRole = 'super_admin' | 'client_admin' | 'editor' | 'author' | 'viewer';

/** The verified acting user inside the verified workspace. Built only from request.tenantContext (server-side state). */
export interface TenantActor {
  id: string;
  role: TenantActorRole;
  clientId: string;
  clientPublicId: string;
  clientSlug: string;
}

export function tenantActor(request: Request): TenantActor {
  const admin = request.authenticatedAdmin;
  const context = request.tenantContext;
  if (!admin) throw new ApiError(401, 'Authentication is required');
  if (!context) throw new ApiError(403, 'An active authorized workspace is required', undefined, undefined, { code: 'WORKSPACE_REQUIRED' });
  return {
    id: admin.id,
    role: context.tenantRole === 'platform_super_admin' ? 'super_admin' : context.tenantRole,
    clientId: context.clientId,
    clientPublicId: context.clientPublicId,
    clientSlug: context.clientSlug
  };
}

/** Roles allowed to manage every record in the workspace (authors are limited to their own). */
export const canManageAllRole = (role: TenantActorRole): boolean => role === 'super_admin' || role === 'client_admin' || role === 'editor';
