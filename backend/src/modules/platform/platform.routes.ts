import { Router, type NextFunction, type Request, type Response } from 'express';
import { authenticateAdmin, requirePlatformCapability } from '../../middlewares/auth/authenticate-admin.js';
import { sendSuccess } from '../../utils/api-response.js';
import { ApiError } from '../../utils/api-error.js';
import type { AuthRequestContext } from '../admin/auth/auth.service.js';
import { createPlatformClientsService } from './platform-clients.service.js';
import { createPlatformUsersService } from './platform-users.service.js';
import {
  assignMembershipSchema, createClientSchema, createUserSchema, idParam, listClientsQuerySchema, listUsersQuerySchema,
  updateClientSchema, updateMembershipSchema, updateUserSchema, uuidParam
} from './platform.validation.js';

function ctx(request: Request): AuthRequestContext {
  return { requestId: request.requestId, ip: request.ip, userAgent: request.header('user-agent') ?? undefined };
}
function adminId(request: Request): string {
  if (!request.authenticatedAdmin) throw new ApiError(401, 'Authentication is required');
  return request.authenticatedAdmin.id;
}
type Handler = (request: Request, response: Response) => Promise<Response>;
const wrap = (handler: Handler) => (request: Request, response: Response, next: NextFunction) => {
  handler(request, response).catch(next);
};
const param = (request: Request, name: string) => String(request.params[name] ?? '');

/** Platform administration. Every route requires the platform Super Admin; tenant roles (including client_admin) are rejected and audited. */
export function createPlatformRouter(): Router {
  const router = Router();
  const clients = createPlatformClientsService();
  const users = createPlatformUsersService();
  router.use(authenticateAdmin);

  const readClients = requirePlatformCapability('platform:clients:read');
  const manageClients = requirePlatformCapability('platform:clients:manage');
  const readUsers = requirePlatformCapability('platform:users:read');
  const manageUsers = requirePlatformCapability('platform:users:manage');
  const manageMemberships = requirePlatformCapability('platform:memberships:manage');

  router.post('/clients', manageClients, (req, res, next) => req.body?.administrator ? manageUsers(req, res, (err?: unknown) => err ? next(err) : manageMemberships(req, res, next)) : next(), wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return sendSuccess(res, 'Client created', await clients.create(adminId(req), createClientSchema.parse(req.body), ctx(req)), 201);
  }));
  router.get('/clients', readClients, wrap(async (req, res) => sendSuccess(res, 'Clients', await clients.list(listClientsQuerySchema.parse(req.query)))));
  router.get('/clients/:clientPublicId', readClients, wrap(async (req, res) => sendSuccess(res, 'Client', await clients.get(uuidParam.parse(param(req, 'clientPublicId'))))));
  router.patch('/clients/:clientPublicId', manageClients, wrap(async (req, res) => sendSuccess(res, 'Client updated', await clients.update(adminId(req), uuidParam.parse(param(req, 'clientPublicId')), updateClientSchema.parse(req.body), ctx(req)))));
  router.post('/clients/:clientPublicId/activate', manageClients, wrap(async (req, res) => sendSuccess(res, 'Client activated', await clients.setStatus(adminId(req), uuidParam.parse(param(req, 'clientPublicId')), 'active', ctx(req)))));
  router.post('/clients/:clientPublicId/deactivate', manageClients, wrap(async (req, res) => sendSuccess(res, 'Client deactivated', await clients.setStatus(adminId(req), uuidParam.parse(param(req, 'clientPublicId')), 'inactive', ctx(req)))));
  router.get('/clients/:clientPublicId/summary', readClients, wrap(async (req, res) => sendSuccess(res, 'Client workspace summary', await clients.summary(uuidParam.parse(param(req, 'clientPublicId'))))));
  router.get('/clients/:clientPublicId/memberships', readUsers, wrap(async (req, res) => sendSuccess(res, 'Client memberships', await users.listForClient(uuidParam.parse(param(req, 'clientPublicId'))))));

  router.post('/users', manageUsers, (req, res, next) => Array.isArray(req.body?.memberships) && req.body.memberships.length ? manageMemberships(req, res, next) : next(), wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return sendSuccess(res, 'Admin user created', await users.create(adminId(req), createUserSchema.parse(req.body), ctx(req)), 201);
  }));
  router.get('/users', readUsers, wrap(async (req, res) => sendSuccess(res, 'Admin users', await users.list(listUsersQuerySchema.parse(req.query)))));
  router.get('/users/:userId', readUsers, wrap(async (req, res) => sendSuccess(res, 'Admin user', await users.get(idParam.parse(param(req, 'userId'))))));
  router.patch('/users/:userId', manageUsers, wrap(async (req, res) => sendSuccess(res, 'Admin user updated', await users.update(adminId(req), idParam.parse(param(req, 'userId')), updateUserSchema.parse(req.body), ctx(req)))));
  router.post('/users/:userId/activate', manageUsers, wrap(async (req, res) => sendSuccess(res, 'Admin user activated', await users.setStatus(adminId(req), idParam.parse(param(req, 'userId')), 'active', ctx(req)))));
  router.post('/users/:userId/deactivate', manageUsers, wrap(async (req, res) => sendSuccess(res, 'Admin user deactivated', await users.setStatus(adminId(req), idParam.parse(param(req, 'userId')), 'inactive', ctx(req)))));

  router.post('/users/:userId/password-recovery', manageUsers, wrap(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return sendSuccess(res, 'Temporary password issued', await users.recoverPassword(adminId(req), idParam.parse(param(req, 'userId')), ctx(req)));
  }));
  router.get('/users/:userId/memberships', readUsers, wrap(async (req, res) => sendSuccess(res, 'User memberships', await users.listForUser(idParam.parse(param(req, 'userId'))))));
  router.post('/users/:userId/memberships', manageMemberships, wrap(async (req, res) => sendSuccess(res, 'Membership assigned', await users.assign(adminId(req), idParam.parse(param(req, 'userId')), assignMembershipSchema.parse(req.body), ctx(req)), 201)));
  router.patch('/users/:userId/memberships/:clientPublicId', manageMemberships, wrap(async (req, res) => sendSuccess(res, 'Membership updated', await users.updateMembership(adminId(req), idParam.parse(param(req, 'userId')), uuidParam.parse(param(req, 'clientPublicId')), updateMembershipSchema.parse(req.body), ctx(req)))));
  router.delete('/users/:userId/memberships/:clientPublicId', manageMemberships, wrap(async (req, res) => sendSuccess(res, 'Membership revoked', await users.revoke(adminId(req), idParam.parse(param(req, 'userId')), uuidParam.parse(param(req, 'clientPublicId')), ctx(req)))));

  return router;
}
