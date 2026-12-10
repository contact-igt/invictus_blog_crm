import type { AuthenticatedAdmin } from '../modules/admin/auth/auth.service.js';
import type { TenantContext, WorkspaceRejection } from '../modules/admin/tenant/tenant-context.js';

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      authenticatedAdmin?: AuthenticatedAdmin;
      /** Present only when the session's workspace was re-validated against the database on this request. */
      tenantContext?: TenantContext;
      /** Why the session's stored workspace (if any) is not usable on this request. */
      workspaceRejection?: WorkspaceRejection;
    }
  }
}

export {};
