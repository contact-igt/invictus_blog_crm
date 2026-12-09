import { Router } from 'express';
import { authenticateAdmin, requireTenantCapability, requireTenantContext } from '../../middlewares/auth/authenticate-admin.js';
import { createCustomTemplateController } from './custom-template.controller.js';

export function createCustomTemplateRouter(): Router {
  const router = Router();
  const controller = createCustomTemplateController();
  router.use(authenticateAdmin, requireTenantContext);

  router.get('/', requireTenantCapability('template:read'), controller.list);
  router.post('/', requireTenantCapability('template:create'), controller.create);
  router.get('/:id', requireTenantCapability('template:read'), controller.detail);
  router.patch('/:id', requireTenantCapability('template:create'), controller.update);
  router.get('/:id/versions', requireTenantCapability('template:read'), controller.listVersions);
  router.get('/:id/versions/:versionId', requireTenantCapability('template:read'), controller.getVersion);
  router.post('/:id/versions', requireTenantCapability('template:create'), controller.createVersion);
  router.post('/:id/duplicate', requireTenantCapability('template:create'), controller.duplicate);
  router.post('/:id/activate', requireTenantCapability('template:create'), controller.activate);
  router.post('/:id/archive', requireTenantCapability('template:create'), controller.archive);
  router.post('/:id/restore', requireTenantCapability('template:create'), controller.restore);
  router.delete('/:id', requireTenantCapability('template:delete'), controller.permanentlyDelete);

  return router;
}
