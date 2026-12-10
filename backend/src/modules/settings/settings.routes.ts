import { Router, type NextFunction, type Request, type Response } from 'express';
import { authenticateAdmin, requireTenantCapability, requireTenantContext } from '../../middlewares/auth/authenticate-admin.js';
import { publicClientId } from '../../middlewares/public-client.js';
import { sendSuccess } from '../../utils/api-response.js';
import { tenantActor } from '../admin/tenant/tenant-actor.js';
import { updateSettingsSchema } from './settings.definitions.js';
import { getClientSettings, getPublicClientSettings, updateClientSettings } from './settings.service.js';

type Handler = (request: Request, response: Response) => Promise<Response>;
const wrap = (handler: Handler) => (request: Request, response: Response, next: NextFunction) => {
  handler(request, response).catch(next);
};

/** Authenticated client settings. The client always comes from the trusted tenant context, never from the request body or path. */
export function createSettingsRouter(): Router {
  const router = Router();
  router.use(authenticateAdmin, requireTenantContext);
  router.get('/', requireTenantCapability('settings:read'), wrap(async (req, res) => sendSuccess(res, 'Client settings', await getClientSettings(tenantActor(req).clientId))));
  router.patch('/', requireTenantCapability('settings:manage'), wrap(async (req, res) => {
    const patch = updateSettingsSchema.parse(req.body);
    const context = { requestId: req.requestId, ip: req.ip, userAgent: req.header('user-agent') ?? undefined };
    return sendSuccess(res, 'Client settings updated', await updateClientSettings(tenantActor(req), patch, context));
  }));
  return router;
}

/** Public branding for the client resolved by resolvePublicClient (mounted behind it). Approved public fields only. */
export function createPublicSettingsRouter(): Router {
  const router = Router();
  router.get('/', wrap(async (req, res) => sendSuccess(res, 'Client public settings', await getPublicClientSettings(publicClientId(req)))));
  return router;
}
