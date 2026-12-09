import { closeDatabase } from '../config/database.js';
import { env } from '../config/environment.js';
import { assertLocalInvictusTarget } from './db-maintenance.js';
import { readSuperAdminCredentials, resetPlatformSuperAdminPassword } from '../services/security/super-admin-setup.service.js';

// Usage: npm run admin:reset-password
// Reads INITIAL_SUPER_ADMIN_EMAIL and INITIAL_SUPER_ADMIN_PASSWORD (the NEW password) from backend/.env.
// Explicit command only: it is never invoked at backend startup.
async function run(): Promise<void> {
  assertLocalInvictusTarget();
  const { email, password } = readSuperAdminCredentials(process.env, { requireName: false });
  console.log(`Target: ${env.APP_STAGE} | ${env.DB_HOST}:${env.DB_PORT} | database "${env.DB_NAME}"`);
  const result = await resetPlatformSuperAdminPassword({ email, password });
  console.log(`Password updated for ${result.email}; ${result.revokedSessions} session(s) revoked.`);
}

void run()
  .catch((error: unknown) => {
    console.error(`Password reset failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  })
  .finally(() => closeDatabase().catch(() => undefined));
