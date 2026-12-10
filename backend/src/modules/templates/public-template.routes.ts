import { Router } from 'express';
import { createPublicTemplateController } from './template.controller.js';

export function createPublicTemplateRouter(): Router {
  const router = Router();
  const controller = createPublicTemplateController();

  router.get('/', controller.list);
  router.get('/:templateKey', controller.detail);

  return router;
}
