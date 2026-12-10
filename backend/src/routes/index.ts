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
import { createPublicSettingsRouter, createSettingsRouter } from '../modules/settings/settings.routes.js';
import { resolvePublicClient } from '../middlewares/public-client.js';

export function createApiRouter(databaseCheck: DatabaseCheck): Router {
  const router = Router();
  router.use('/health', createHealthRouter(databaseCheck));
  router.use('/auth', createAdminAuthRouter());
  router.use('/admin/auth', createAdminAuthRouter());
  // Phase 2: only these explicitly verified routes are enabled. Everything below stays fail-closed.
  router.use('/platform', createPlatformRouter());
  router.use('/workspace', createWorkspaceRouter());
  // Phase 3: tenant-scoped blogs, templates, media, dashboard and public content (explicitly enabled; trusted tenant context).
  router.use('/dashboard', createDashboardRouter());
  router.use('/media', createMediaRouter());
  router.use('/blogs', createBlogRouter());
  router.use('/templates', createTemplateRouter());
  router.use('/custom-templates', createCustomTemplateRouter());
  // Public content: canonical path-based client, plus aliases that require X-Client-Public-Id or ?client_public_id.
  router.use('/public/clients/:clientPublicId/blogs', resolvePublicClient, createPublicBlogRouter());
  router.use('/public/clients/:clientPublicId/templates', resolvePublicClient, createPublicTemplateRouter());
  router.use('/public/blogs', resolvePublicClient, createPublicBlogRouter());
  router.use('/public/templates', resolvePublicClient, createPublicTemplateRouter());
  // Phase 4: tenant-scoped newsletter (explicit mounts only; the broad legacy switch stays off and mounts nothing).
  router.use('/public/clients/:clientPublicId/newsletter', resolvePublicClient, createPublicNewsletterRouter());
  router.use('/public/newsletter', resolvePublicClient, createPublicNewsletterRouter());
  router.use('/admin/newsletter', createAdminNewsletterRouter());
  // Phase 5: client settings and branding.
  router.use('/settings', createSettingsRouter());
  router.use('/public/clients/:clientPublicId/settings', resolvePublicClient, createPublicSettingsRouter());
  router.use('/public/settings', resolvePublicClient, createPublicSettingsRouter());
  return router;
}




