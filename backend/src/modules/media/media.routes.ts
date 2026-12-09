import { Router } from 'express';
import { MulterError } from 'multer';
import { ApiError } from '../../utils/api-error.js';
import { authenticateAdmin, requireTenantCapability, requireTenantContext } from '../../middlewares/auth/authenticate-admin.js';
import { createMediaController } from './media.controller.js';
import { mediaUploadLimitsBytes, uploadMediaFileMiddleware } from './media.validation.js';

export function createMediaRouter(): Router {
  const router = Router();
  const controller = createMediaController();

  router.use(authenticateAdmin, requireTenantContext);

  router.get('/assets', requireTenantCapability('media:read'), controller.list);
  router.get('/assets/trash', requireTenantCapability('media:read'), controller.trashList);
  router.get('/assets/:id', requireTenantCapability('media:read'), controller.detail);

  router.post('/assets', requireTenantCapability('media:upload'), (request, response, next) => {
    uploadMediaFileMiddleware(request, response, (error: unknown) => {
      if (error instanceof MulterError && error.code === 'LIMIT_FILE_SIZE') {
        next(new ApiError(413, `Image is too large. Maximum upload size is ${mediaUploadLimitsBytes.hero} bytes`));
        return;
      }
      if (error) {
        next(error);
        return;
      }
      void controller.upload(request, response, next);
    });
  });
  router.patch('/assets/:id', requireTenantCapability('media:upload'), controller.update);
  router.post('/assets/:id/restore', requireTenantCapability('media:upload'), controller.restore);
  router.delete('/assets/:id/permanent', requireTenantCapability('media:manage'), controller.permanentDelete);
  router.delete('/assets/:id', requireTenantCapability('media:upload'), controller.softDelete);

  return router;
}



