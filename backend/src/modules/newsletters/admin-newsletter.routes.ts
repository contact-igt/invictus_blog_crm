import { Router } from 'express';
import { authenticateAdmin, requirePlatformCapability, requireTenantCapability, requireTenantContext } from '../../middlewares/auth/authenticate-admin.js';
import { createAdminSubscriberController } from './admin-subscriber.controller.js';
import { createAdminCampaignController } from './admin-campaign.controller.js';

export function createAdminNewsletterRouter(): Router {
  const router = Router();

  router.use(authenticateAdmin);

  const subscriberController = createAdminSubscriberController();
  const campaignController = createAdminCampaignController();

  // The worker (heartbeat, SMTP state) is shared platform infrastructure: only the platform Super Admin may read it.
  router.get('/worker-health', requirePlatformCapability('platform:clients:read'), campaignController.workerHealth);

  router.use(requireTenantContext);
  const read = requireTenantCapability('newsletter:read');
  const manage = requireTenantCapability('newsletter:manage');
  const send = requireTenantCapability('newsletter:send');
  const exporter = requireTenantCapability('newsletter:export');

  // Subscriber endpoints
  router.get('/subscribers', read, subscriberController.list);
  router.get('/subscribers/stats', read, subscriberController.stats);
  router.get('/subscribers/export', exporter, subscriberController.exportCsv);
  router.post('/subscribers', manage, subscriberController.create);
  router.get('/subscribers/:id', read, subscriberController.getDetail);
  router.post('/subscribers/:id/resend-verification', manage, subscriberController.resendVerification);
  router.post('/subscribers/:id/send-resubscription', manage, subscriberController.sendResubscription);
  router.delete('/subscribers/:id', manage, subscriberController.delete);
  router.post('/test-email', send, subscriberController.testSmtpEmail);

  // Campaign endpoints
  router.get('/campaigns', read, campaignController.list);
  router.get('/campaigns/stats', read, campaignController.stats);
  router.post('/campaigns', manage, campaignController.create);
  router.get('/campaigns/:id/queue-preview', read, campaignController.queuePreview);
  router.get('/campaigns/:id/delivery-diagnostics', read, campaignController.deliveryDiagnostics);
  router.get('/campaigns/:id', read, campaignController.getDetail);
  router.patch('/campaigns/:id', manage, campaignController.update);
  router.post('/campaigns/:id/send-test', send, campaignController.sendTest);
  router.post('/campaigns/:id/queue', send, campaignController.queue);
  router.post('/campaigns/:id/pause', send, campaignController.pause);
  router.post('/campaigns/:id/resume', send, campaignController.resume);
  router.post('/campaigns/:id/retry-failed', send, campaignController.retryFailed);
  router.post('/campaigns/:id/cancel', send, campaignController.cancel);
  router.delete('/campaigns/:id', manage, campaignController.delete);

  return router;
}
