import { closeDatabase } from '../config/database.js';
import { env } from '../config/environment.js';
import { provisionPlatformSuperAdmin } from '../services/security/super-admin-setup.service.js';

// Usage: npm run admin:setup-super-admin [-- --allow-additional] [-- --confirm-production]
// Credentials come from INITIAL_SUPER_ADMIN_NAME / INITIAL_SUPER_ADMIN_EMAIL (environment or .env) and
// INITIAL_SUPER_ADMIN_PASSWORD (environment) or a hidden interactive prompt. Nothing is hardcoded or printed.

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) return reject(new Error('INITIAL_SUPER_ADMIN_PASSWORD is not set and no interactive terminal is available'));
    process.stdout.write(question);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    let value = '';
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          process.stdin.setRawMode(false);
          process.stdin.pause();
          process.stdin.off('data', onData);
          process.stdout.write('\n');
          return resolve(value);
        }
        if (char === '\u0003') { process.stdin.setRawMode(false); return reject(new Error('Cancelled')); }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
      }
    };
    process.stdin.on('data', onData);
  });
}

async function run(): Promise<void> {
  const args = new Set(process.argv.slice(2));
  if (env.APP_STAGE === 'production' && !args.has('--confirm-production')) {
    throw new Error('Refusing to run against production without --confirm-production');
  }
  const name = process.env.INITIAL_SUPER_ADMIN_NAME?.trim();
  const email = process.env.INITIAL_SUPER_ADMIN_EMAIL?.trim();
  if (!name || !email) throw new Error('Set INITIAL_SUPER_ADMIN_NAME and INITIAL_SUPER_ADMIN_EMAIL');
  const password = process.env.INITIAL_SUPER_ADMIN_PASSWORD || await promptHidden('Super Admin password (hidden): ');

  console.log(`Target: ${env.APP_STAGE} database "${env.DB_NAME}" on ${env.DB_HOST}:${env.DB_PORT}`);
  const result = await provisionPlatformSuperAdmin({ name, email, password }, { allowAdditional: args.has('--allow-additional') });
  console.log(result.status === 'created' ? `Super Admin created: ${result.email}` : `Super Admin already exists (unchanged): ${result.email}`);
}

void run()
  .catch((error: unknown) => {
    console.error(`Setup failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  })
  .finally(() => closeDatabase().catch(() => undefined));
