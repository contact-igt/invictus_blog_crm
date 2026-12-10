import compression from 'compression';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { authenticateDatabase } from './config/database.js';
import { corsOptions } from './config/cors.js';
import { initializeAuthAssociations, initializeBlogAssociations, initializeCustomTemplateAssociations, initializeMediaAssociations, initializeNewsletterAssociations, initializeTenantAssociations } from './database/associations/index.js';
import { initializeAuthModels, initializeBlogModels, initializeCustomTemplateModels, initializeMediaModels, initializeNewsletterModels, initializeTenantModels } from './database/models/index.js';
import { env } from './config/environment.js';
import { errorHandler } from './middlewares/error-handler.js';
import { notFound } from './middlewares/not-found.js';
import { requestId } from './middlewares/request-id.js';
import { requestLogger } from './middlewares/request-logger.js';
import { createPublicReadRateLimiter, createPublicWriteRateLimiter, createRateLimiter } from './middlewares/rate-limit.js';
import { createApiRouter } from './routes/index.js';
import type { DatabaseCheck } from './modules/health/health.service.js';

export function createApp(
  databaseCheck: DatabaseCheck = authenticateDatabase,
  rateLimitMax = env.RATE_LIMIT_MAX
): Express {
  initializeAuthModels();
  initializeMediaModels();
  initializeBlogModels();
  initializeCustomTemplateModels();
  initializeNewsletterModels();
  initializeTenantModels();
  initializeAuthAssociations();
  initializeMediaAssociations();
  initializeBlogAssociations();
  initializeCustomTemplateAssociations();
  initializeNewsletterAssociations();
  initializeTenantAssociations();

  const app = express();
  app.disable('x-powered-by');
  // Only the configured number of trusted proxy hops may supply the client IP; arbitrary X-Forwarded-For is ignored.
  app.set('trust proxy', env.TRUST_PROXY_HOPS);
  app.use(requestId);
  app.use(requestLogger);
  app.use(helmet());
  app.use(createPublicReadRateLimiter());
  app.use(createPublicWriteRateLimiter());
  app.use(cors(corsOptions));
  app.use(compression());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));
  app.use(createRateLimiter(rateLimitMax));
  app.use(env.API_PREFIX, createApiRouter(databaseCheck));
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
