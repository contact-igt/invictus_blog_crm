/**
 * config.ts
 * ─────────
 * Environment-aware configuration module
 * Dynamically loads API endpoints based on environment using ENV-specific variables
 */

const ENV = process.env.NEXT_PUBLIC_ENV || 'local';

const getApiUrl = () => {
  const urls = {
    local: process.env.NEXT_PUBLIC_LOCAL_API_URL,
    dev: process.env.NEXT_PUBLIC_DEV_API_URL,
    production: process.env.NEXT_PUBLIC_PROD_API_URL,
  };

  // Blank values count as "not configured" so the API client reports it instead of building a broken URL.
  return urls[ENV as keyof typeof urls]?.trim() || undefined;
};

const API_URL = getApiUrl();
const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || 'Invictus Blog CRM';

const config = {
  env: ENV,
  isDev: ENV === 'dev',
  isLocal: ENV === 'local',
  isProd: ENV === 'production',
  apiUrl: API_URL,
  appName: APP_NAME,

  api: {
    base: API_URL,
  },

  features: {
    debug: ENV !== 'production',
    analytics: ENV === 'production',
    customTemplateBuilder: process.env.NEXT_PUBLIC_CUSTOM_TEMPLATE_BUILDER_ENABLED === 'true',
  },
};

export default config;
