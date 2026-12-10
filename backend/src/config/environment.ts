import 'dotenv/config';
import { z } from 'zod';
const appStageSchema = z.enum(['local', 'development', 'production']);
const databaseKeys = ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'] as const;

function selectStageEnvironment(input: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const requestedStage = input.APP_STAGE || (input.NODE_ENV === 'production' ? 'production' : 'local');
  const appStage = requestedStage === 'dev' ? 'development' : requestedStage === 'prod' ? 'production' : requestedStage;
  const prefix = appStage.toUpperCase();
  const selected: NodeJS.ProcessEnv = {
    ...input,
    APP_STAGE: appStage,
    NODE_ENV: input.NODE_ENV === 'test' ? 'test' : appStage === 'production' ? 'production' : 'development'
  };

  for (const key of databaseKeys) {
    selected[key] = input[`${prefix}_${key}`] ?? input[key];
  }

  return selected;
}

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const requiredEnvironmentGroups = {
  database: ['DB_HOST', 'DB_PORT', 'DB_NAME', 'DB_USER'],
  jwt: ['JWT_ACCESS_SECRET', 'JWT_ACCESS_EXPIRES_IN', 'JWT_ISSUER', 'JWT_AUDIENCE'],
  initialSuperAdmin: ['INITIAL_SUPER_ADMIN_NAME', 'INITIAL_SUPER_ADMIN_EMAIL', 'INITIAL_SUPER_ADMIN_PASSWORD'],
  r2: [
    'CLOUDFLARE_ACCOUNT_ID',
    'R2_ACCESS_KEY_ID',
    'R2_SECRET_ACCESS_KEY',
    'R2_BUCKET_NAME',
    'R2_REGION',
    'R2_ENDPOINT',
    'R2_PUBLIC_BASE_URL',
    'R2_MAX_FILE_SIZE_MB',
    'R2_ALLOWED_IMAGE_TYPES'
  ],
  smtp: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASSWORD', 'MAIL_FROM_EMAIL']
} as const;

export function getEnvironmentCompleteness(input: NodeJS.ProcessEnv) {
  const selectedInput = selectStageEnvironment(input);
  return Object.fromEntries(
    Object.entries(requiredEnvironmentGroups).map(([group, keys]) => {
      const missing = [...keys].filter((key) => !selectedInput[key]?.trim());
      return [group, { complete: missing.length === 0, missing }];
    })
  ) as Record<keyof typeof requiredEnvironmentGroups, { complete: boolean; missing: string[] }>;
}
const environmentSchema = z.object({
  APP_STAGE: appStageSchema.default('local'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(5000),
  API_PREFIX: z.string().startsWith('/').default('/api/v1'),
  APP_VERSION: z.string().default('0.1.0'),
  DB_HOST: z.string().min(1).default('127.0.0.1'),
  DB_PORT: z.coerce.number().int().min(1).max(65_535).default(3306),
  // There must never be a Pixel Eye fallback here. A developer must explicitly
  // configure the isolated Invictus database before connecting.
  DB_NAME: z.string().min(1),
  DB_USER: z.string().min(1),
  DB_PASSWORD: z.string().default(''),
  DB_LOGGING: booleanString,
  ADMIN_FRONTEND_URL: z.string().url().default('http://localhost:3000'),
  // Static origins for the admin frontend / protected APIs only. Client websites are allowed on /public/* from their
  // registered website_url / public_host (see config/cors.ts), so onboarding a client never edits this.
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  // Separate public buckets (per caller IP + addressed client). Reads are generous for server-side rendering; writes are strict.
  PUBLIC_READ_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(3000),
  PUBLIC_WRITE_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
  // Number of trusted reverse-proxy hops in front of the API (0 = none; forwarded headers are ignored). Never 'true'.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_EXPIRES_IN: z.string().regex(/^\d+[smhd]$/).default('15m'),
  JWT_ISSUER: z.string().min(1).default('invictus-blog-crm-api'),
  JWT_AUDIENCE: z.string().min(1).default('invictus-blog-crm-admin'),
  // Name of the HttpOnly refresh cookie. Override it (with a different API port/host) to run an isolated instance beside another.
  REFRESH_COOKIE_NAME: z.string().regex(/^[A-Za-z0-9_]{3,64}$/).default('pe_refresh_token'),
  REFRESH_TOKEN_EXPIRES_IN_DAYS: z.coerce.number().int().positive().max(90).default(30),
  AUTH_MAX_FAILED_ATTEMPTS: z.coerce.number().int().positive().max(20).default(5),
  AUTH_LOCK_MINUTES: z.coerce.number().int().positive().max(1440).default(15),
  AUTH_SESSION_HISTORY_RETENTION_DAYS: z.coerce.number().int().positive().max(3650).default(30),
  AUTH_MAX_ACTIVE_SESSIONS_PER_USER: z.coerce.number().int().positive().max(100).default(5),
  MEDIA_TRASH_RETENTION_DAYS: z.coerce.number().int().positive().max(3650).default(30),
  MEDIA_TRASH_PURGE_BATCH_SIZE: z.coerce.number().int().positive().max(500).default(50),
  CLOUDFLARE_ACCOUNT_ID: z.string().default(''),
  R2_ACCESS_KEY_ID: z.string().default(''),
  R2_SECRET_ACCESS_KEY: z.string().default(''),
  R2_BUCKET_NAME: z.string().default(''),
  R2_REGION: z.string().default('auto'),
  R2_ENDPOINT: z.string().url().or(z.literal('')).default(''),
  R2_PUBLIC_BASE_URL: z.string().url().or(z.literal('')).default(''),
  R2_MAX_FILE_SIZE_MB: z.coerce.number().positive().max(25).default(5),
  R2_ALLOWED_IMAGE_TYPES: z.string().default('image/jpeg,image/png,image/webp,image/avif'),
  SMTP_HOST: z.string().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(587),
  SMTP_SECURE: booleanString,
  SMTP_USER: z.string().default(''),
  SMTP_PASSWORD: z.string().default(''),
  SMTP_CONNECTION_TIMEOUT_MS: z.coerce.number().int().positive().max(120_000).default(10_000),
  SMTP_GREETING_TIMEOUT_MS: z.coerce.number().int().positive().max(120_000).default(10_000),
  SMTP_SOCKET_TIMEOUT_MS: z.coerce.number().int().positive().max(300_000).default(20_000),
  // Shared platform sending mailbox. The display name is each client's name; reply-to is a per-client setting.
  MAIL_FROM_EMAIL: z.union([z.literal(''), z.string().email()]).default(''),
  // Hashes visitor identifiers for feedback de-duplication. The default exists only so local/dev/test boot; production
  // requires an explicit, strong, non-placeholder value (enforced in validateEnvironment below).
  FEEDBACK_VISITOR_HASH_SECRET: z.string().default('local-development-feedback-secret-not-for-prod'),
  // A local-dev-only default so unconfigured dev/test environments still
  // boot. Minimum-strength and placeholder rejection are enforced only for
  // NODE_ENV === 'production' (below, alongside the other
  // requiredProductionKeys) — not schema-wide — so this default itself,
  // and any short value a developer sets locally, never blocks local/dev/test
  // startup, only a production one.
  NEWSLETTER_HASH_SECRET: z.string().default('local-development-newsletter-secret-not-for-prod'),
  NEWSLETTER_VERIFICATION_TOKEN_TTL_HOURS: z.coerce.number().int().positive().max(720).default(24),
  NEWSLETTER_VERIFICATION_RESEND_COOLDOWN_MINUTES: z.coerce.number().int().positive().max(1440).default(5),
  NEWSLETTER_STALE_DELIVERY_MINUTES: z.coerce.number().int().positive().max(1440).default(30),
  NEWSLETTER_WORKER_BATCH_SIZE: z.coerce.number().int().positive().max(500).default(50),
  NEWSLETTER_WORKER_CONCURRENCY: z.coerce.number().int().positive().max(100).default(5),
  NEWSLETTER_WORKER_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().positive().max(300_000).default(10_000),
  NEWSLETTER_WORKER_HEARTBEAT_STALE_MS: z.coerce.number().int().positive().max(3_600_000).default(45_000),
  NEWSLETTER_WORKER_POLL_INTERVAL_MS: z.coerce.number().int().positive().max(300_000).default(10_000),
  NEWSLETTER_AUTO_PAUSE_CONSECUTIVE_ERRORS: z.coerce.number().int().positive().max(100).default(3),
  NEWSLETTER_AUTO_PAUSE_MIN_ATTEMPTS: z.coerce.number().int().positive().max(10_000).default(10),
  NEWSLETTER_AUTO_PAUSE_FAILURE_PERCENT: z.coerce.number().min(1).max(100).default(50),
  NEWSLETTER_RATE_LIMIT_PAUSE_SECONDS: z.coerce.number().int().positive().max(86_400).default(300),
  NEWSLETTER_MAX_ATTEMPTS: z.coerce.number().int().positive().max(10).default(3),
  NEWSLETTER_RETRY_BASE_DELAY_SECONDS: z.coerce.number().int().positive().max(3600).default(60),
  // Delivery stays off unless explicitly enabled (set true on the worker service only).
  ENABLE_NEWSLETTER_DELIVERY: booleanString,
  ENABLE_MEDIA_DESTRUCTIVE_JOBS: booleanString,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info')
});

export type Environment = z.infer<typeof environmentSchema> & { corsOrigins: string[] };

export function validateEnvironment(input: NodeJS.ProcessEnv): Environment {
  const selectedInput = selectStageEnvironment(input);
  const result = environmentSchema.safeParse(selectedInput);
  if (!result.success) {
    const details = result.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const corsOrigins = result.data.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean);
  if (corsOrigins.includes('*')) {
    throw new Error('Invalid environment configuration: CORS_ORIGINS cannot use wildcard when credentials are enabled');
  }
  const invalidOrigin = corsOrigins.some((origin) => !z.string().url().safeParse(origin).success);
  if (invalidOrigin) {
    throw new Error('Invalid environment configuration: CORS_ORIGINS must contain valid URLs');
  }

  if (result.data.NEWSLETTER_WORKER_HEARTBEAT_STALE_MS < result.data.NEWSLETTER_WORKER_HEARTBEAT_INTERVAL_MS * 3) {
    throw new Error(
      'Invalid environment configuration: NEWSLETTER_WORKER_HEARTBEAT_STALE_MS must be at least NEWSLETTER_WORKER_HEARTBEAT_INTERVAL_MS × 3'
    );
  }

  if (result.data.NODE_ENV === 'production') {
    const requiredProductionKeys = [
      'DB_HOST',
      'DB_NAME',
      'DB_USER',
      'DB_PASSWORD',
      'ADMIN_FRONTEND_URL',
      'CORS_ORIGINS',
      'JWT_ACCESS_SECRET',
      'NEWSLETTER_HASH_SECRET',
      'FEEDBACK_VISITOR_HASH_SECRET'
    ] as const;
    const missing = requiredProductionKeys.filter((key) => !selectedInput[key]?.trim());
    if (missing.length > 0) {
      throw new Error(`Invalid production environment configuration: missing ${missing.join(', ')}`);
    }

    // NEWSLETTER_HASH_SECRET signs unsubscribe tokens (see unsubscribe-token.service.ts) and
    // FEEDBACK_VISITOR_HASH_SECRET hashes visitor identity for feedback. A weak or well-known value lets anyone forge
    // unsubscribe tokens or predict visitor hashes. Presence and the schema-level checks are not enough on their own:
    // also reject every known placeholder value, including the local-dev defaults.
    const MIN_SECRET_LENGTH = 32;
    const knownPlaceholders = new Set([
      'default-newsletter-secret-change-in-prod',
      'default-feedback-secret-change-in-prod',
      'change-me-to-secure-random-value',
      'local-development-newsletter-secret-not-for-prod',
      'local-development-feedback-secret-not-for-prod'
    ]);
    for (const key of ['NEWSLETTER_HASH_SECRET', 'FEEDBACK_VISITOR_HASH_SECRET'] as const) {
      const secret = result.data[key].trim();
      const looksLikeAPlaceholder =
        knownPlaceholders.has(secret.toLowerCase()) ||
        /change[\s_-]?me/i.test(secret) ||
        /^default[\s_-]/i.test(secret) ||
        /^local[\s_-]?development/i.test(secret);
      if (looksLikeAPlaceholder) {
        throw new Error(
          `Invalid production environment configuration: ${key} is set to a known placeholder value — replace it with a cryptographically strong random secret`
        );
      }
      if (secret.length < MIN_SECRET_LENGTH) {
        throw new Error(`Invalid production environment configuration: ${key} must be at least ${MIN_SECRET_LENGTH} characters`);
      }
    }
  }

  if (result.data.R2_BUCKET_NAME && !result.data.CLOUDFLARE_ACCOUNT_ID) {
    throw new Error('Invalid environment configuration: R2_BUCKET_NAME requires explicit Invictus R2 credentials');
  }

  return {
    ...result.data,
    corsOrigins
  };
}

export const env = validateEnvironment(process.env);













