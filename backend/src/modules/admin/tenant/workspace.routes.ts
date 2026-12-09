import { Router } from 'express';
import { authenticateAdmin, requireTenantCapability } from '../../../middlewares/auth/authenticate-admin.js';
import { sendSuccess } from '../../../utils/api-response.js';
import { describeTenantContext } from './tenant-context.js';
import { roleHasTenantCapability, tenantCapabilities } from '../authorization/capabilities.js';

/** Tenant-scoped routes enabled in Phase 2: only the verified workspace context. */
export function createWorkspaceRouter(): Router {
  const router = Router();
  router.use(authenticateAdmin);
  router.get('/context', requireTenantCapability('workspace:read'), (request, response) => {
    const context = request.tenantContext!;
    return sendSuccess(response, 'Workspace context', {
      ...describeTenantContext(context),
      capabilities: tenantCapabilities.filter((capability) => roleHasTenantCapability(context.tenantRole, capability))
    });
  });
  return router;
}
