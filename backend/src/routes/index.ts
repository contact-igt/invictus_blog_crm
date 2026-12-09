import { Router } from 'express';
import type { DatabaseCheck } from '../modules/health/health.service.js';
import { createAdminAuthRouter } from '../modules/admin/auth/auth.routes.js';
import { createHealthRouter } from '../modules/health/health.routes.js';
import { createMediaRouter } from '../modules/media/media.routes.js';
import { createBlogRouter } from '../modules/blogs/blog.routes.js';
import { createPublicBlogRouter } from '../modules/blogs/public-blog.routes.js';
import { createTemplateRouter } from '../modules/templates/template.routes.js';
import { createPublicTemplateRouter } from '../modules/templates/public-template.routes.js';
import { createCustomTemplateRouter } from '../modules/custom-templates/custom-template.routes.js';
import { createDashboardRouter } from '../modules/dashboard/dashboard.routes.js';
import { createPublicNewsletterRouter } from '../modules/newsletters/public-newsletter.routes.js';
import { createAdminNewsletterRouter } from '../modules/newsletters/admin-newsletter.routes.js';
import { createPlatformRouter } from '../modules/platform/platform.routes.js';
import { createWorkspaceRouter } from '../modules/admin/tenant/workspace.routes.js';
import { env } from '../config/environment.js';

export function createApiRouter(databaseCheck: DatabaseCheck): Router {
  const router = Router();
  router.use('/health', createHealthRouter(databaseCheck));
  router.use('/auth', createAdminAuthRouter());
  router.use('/admin/auth', createAdminAuthRouter());
  // Phase 2: only these explicitly verified routes are enabled. Everything below stays fail-closed.
  router.use('/platform', createPlatformRouter());
  router.use('/workspace', createWorkspaceRouter());
  // Phase 1 has tenant columns but not tenant authentication or query scoping.
  // Never expose legacy single-tenant data routes until Phase 2 enables them.
  if (!env.ENABLE_TENANT_LEGACY_ROUTES) return router;
  router.use('/dashboard', createDashboardRouter());
  router.use('/media', createMediaRouter());
  router.use('/blogs', createBlogRouter());
  router.use('/templates', createTemplateRouter());
  router.use('/public/blogs', createPublicBlogRouter());
  router.use('/public/templates', createPublicTemplateRouter());
  router.use('/public/newsletter', createPublicNewsletterRouter());
  router.use('/admin/newsletter', createAdminNewsletterRouter());
  router.use('/custom-templates', createCustomTemplateRouter());
  return router;
}




