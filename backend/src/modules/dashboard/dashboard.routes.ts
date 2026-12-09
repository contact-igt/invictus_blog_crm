import { Router } from 'express';
import { authenticateAdmin, requireTenantCapability, requireTenantContext } from '../../middlewares/auth/authenticate-admin.js';
import { createDashboardController } from './dashboard.controller.js';

export function createDashboardRouter(): Router {
  const router = Router();
  const controller = createDashboardController();

  router.get('/stats', authenticateAdmin, requireTenantContext, requireTenantCapability('workspace:read'), controller.getStats);

  return router;
}
