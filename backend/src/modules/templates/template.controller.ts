import type { NextFunction, Request, Response } from 'express';
import { sendSuccess } from '../../utils/api-response.js';
import { ApiError } from '../../utils/api-error.js';
import { createTemplateService, type TemplateService } from './template.service.js';

/** Protected admin endpoints: usage counts are scoped to the verified workspace client. */
export function createTemplateController(service: TemplateService = createTemplateService()) {
  const workspaceClientId = (request: Request): string => {
    const clientId = request.tenantContext?.clientId;
    if (!clientId) throw new ApiError(403, 'A workspace is required');
    return String(clientId);
  };
  return {
    async list(request: Request, response: Response, next: NextFunction) {
      try { return sendSuccess(response, 'Templates fetched successfully', await service.listTemplates(workspaceClientId(request))); } catch (error) { next(error); }
    },
    async detail(request: Request, response: Response, next: NextFunction) {
      try { return sendSuccess(response, 'Template fetched successfully', await service.getTemplate(String(request.params.templateKey ?? ''), workspaceClientId(request))); } catch (error) { next(error); }
    }
  };
}

/** Public endpoints: no tenant data at all (the client was already resolved and validated by the route). */
export function createPublicTemplateController(service: TemplateService = createTemplateService()) {
  return {
    async list(_request: Request, response: Response, next: NextFunction) {
      try { return sendSuccess(response, 'Templates fetched successfully', service.listPublicTemplates()); } catch (error) { next(error); }
    },
    async detail(request: Request, response: Response, next: NextFunction) {
      try { return sendSuccess(response, 'Template fetched successfully', service.getPublicTemplate(String(request.params.templateKey ?? ''))); } catch (error) { next(error); }
    }
  };
}
