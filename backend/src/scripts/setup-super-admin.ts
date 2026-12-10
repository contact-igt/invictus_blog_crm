import { closeDatabase } from '../config/database.js';
import { env } from '../config/environment.js';
import { assertLocalInvictusTarget } from './db-maintenance.js';
import { provisionPlatformSuperAdmin, readSuperAdminCredentials } from '../services/security/super-admin-setup.service.js';

// Usage: npm run admin:setup-super-admin [-- --allow-additional]
// Reads INITIAL_SUPER_ADMIN_NAME / _EMAIL / _PASSWORD from backend/.env. Never prompts, generates or prints a password.
async function run(): Promise<void> {
  assertLocalInvictusTarget();
  const credentials = readSuperAdminCredentials(process.env, { requireName: true });
  console.log(`Target: ${env.APP_STAGE} | ${env.DB_HOST}:${env.DB_PORT} | database "${env.DB_NAME}"`);
  const result = await provisionPlatformSuperAdmin(credentials, { allowAdditional: process.argv.includes('--allow-additional') });
  console.log(result.status === 'created' ? `Super Admin created: ${result.email}` : `Super Admin already exists (unchanged): ${result.email}`);
}

void run()
  .catch((error: unknown) => {
    console.error(`Setup failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  })
  .finally(() => closeDatabase().catch(() => undefined));
