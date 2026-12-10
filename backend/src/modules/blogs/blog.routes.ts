import './index.js';
import { Router } from 'express';
import { authenticateAdmin, requireTenantCapability, requireTenantContext } from '../../middlewares/auth/authenticate-admin.js';
import { createBlogController } from './blog.controller.js';
import { createAdminFeedbackController } from './admin-feedback.controller.js';

export function createBlogRouter(): Router {
  const router = Router();
  const controller = createBlogController();
  const feedbackController = createAdminFeedbackController();

  router.use(authenticateAdmin, requireTenantContext);

  router.get('/templates', requireTenantCapability('blog:read'), controller.templates);
  router.get('/trash', requireTenantCapability('blog:read'), controller.trashList);
  router.get('/categories', requireTenantCapability('blog:read'), controller.categories);
  router.post('/', requireTenantCapability('blog:create'), controller.create);
  router.get('/', requireTenantCapability('blog:read'), controller.list);
  router.get('/:id/publish-checklist', requireTenantCapability('blog:read'), controller.checklist);
  router.post('/:id/upgrade-custom-template', requireTenantCapability('blog:update'), controller.upgradeCustomTemplate);
  router.post('/:id/publish', requireTenantCapability('blog:publish'), controller.publish);
  router.post('/:id/unpublish', requireTenantCapability('blog:publish'), controller.unpublish);
  router.post('/:id/restore', requireTenantCapability('blog:delete'), controller.restore);
  router.get('/:blogId/feedback-summary', requireTenantCapability('blog:publish'), feedbackController.getSummary);
  router.get('/:id', requireTenantCapability('blog:read'), controller.detail);
  router.patch('/:id', requireTenantCapability('blog:update'), controller.update);
  router.delete('/:id', requireTenantCapability('blog:update'), controller.trash);

  return router;
}
