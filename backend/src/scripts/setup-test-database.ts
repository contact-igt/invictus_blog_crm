import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import mysql from 'mysql2/promise';

/**
 * Creates (idempotently) the isolated local test database `invictus_blog_crm_test`, a dedicated user restricted to it,
 * `backend/.env.test`, the schema from the EXISTING migrations, and the identity marker the test guard requires.
 * It never reads, alters, truncates or drops the development database. Local hosts only.
 *   npm run db:test:setup
 * Administrative credentials (to CREATE DATABASE/USER) come from TEST_DB_ADMIN_USER / TEST_DB_ADMIN_PASSWORD, else the local
 * development connection settings; they are used for those statements only.
 */
const NAME = 'invictus_blog_crm_test';
const USER = 'invictus_test';
const MARKER = 'invictus_blog_crm_test:isolated-test-database:v1';
const ENV_FILE = '.env.test';
const require = createRequire(import.meta.url);

function readEnvFile(): Record<string, string> {
  if (!existsSync(ENV_FILE)) return {};
  return Object.fromEntries(readFileSync(ENV_FILE, 'utf8').split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
}

async function main() {
  const existing = readEnvFile();
  const host = existing.TEST_DB_HOST || '127.0.0.1';
  const port = Number(existing.TEST_DB_PORT || 3306);
  if (!['localhost', '127.0.0.1'].includes(host)) throw new Error('The test database must be local');
  if ((existing.TEST_DB_NAME ?? NAME) !== NAME || !(existing.TEST_DB_USER ?? USER).startsWith(USER)) throw new Error(`${ENV_FILE} must use database "${NAME}" and a user starting with "${USER}"`);
  const password = existing.TEST_DB_PASSWORD || randomBytes(18).toString('base64url');

  const dev = (require('../database/sequelize-config.cjs') as { development: { username: string; password: string } }).development;
  const admin = await mysql.createConnection({ host, port, user: process.env.TEST_DB_ADMIN_USER ?? dev.username, password: process.env.TEST_DB_ADMIN_PASSWORD ?? dev.password });
  try {
    await admin.query(`CREATE DATABASE IF NOT EXISTS \`${NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    for (const accountHost of ['localhost', '127.0.0.1']) {
      await admin.query(`CREATE USER IF NOT EXISTS '${USER}'@'${accountHost}' IDENTIFIED BY ?`, [password]);
      await admin.query(`ALTER USER '${USER}'@'${accountHost}' IDENTIFIED BY ?`, [password]);
      await admin.query(`GRANT ALL PRIVILEGES ON \`${NAME}\`.* TO '${USER}'@'${accountHost}'`);
    }
    await admin.query('FLUSH PRIVILEGES');
  } finally {
    await admin.end();
  }
  if (!existsSync(ENV_FILE)) {
    writeFileSync(ENV_FILE, `# Isolated test database (git-ignored). Used ONLY by database-backed tests.\nTEST_DB_HOST=${host}\nTEST_DB_PORT=${port}\nTEST_DB_NAME=${NAME}\nTEST_DB_USER=${USER}\nTEST_DB_PASSWORD=${password}\n`, { flag: 'wx' });
    console.log(`Created ${ENV_FILE}`);
  }

  const cli = require.resolve('sequelize-cli/lib/sequelize');
  const migrate = spawnSync(process.execPath, [cli, 'db:migrate', '--env', 'test'], {
    stdio: 'inherit',
    env: { ...process.env, TEST_DB_HOST: host, TEST_DB_PORT: String(port), TEST_DB_NAME: NAME, TEST_DB_USER: USER, TEST_DB_PASSWORD: password }
  });
  if (migrate.status !== 0) throw new Error('Migrations failed against the test database');

  const conn = await mysql.createConnection({ host, port, user: USER, password, database: NAME });
  try {
    await conn.query('CREATE TABLE IF NOT EXISTS `__test_database_identity` (marker VARCHAR(191) NOT NULL PRIMARY KEY)');
    await conn.query('INSERT IGNORE INTO `__test_database_identity` (marker) VALUES (?)', [MARKER]);
  } finally {
    await conn.end();
  }
  console.log(`Isolated test database "${NAME}" is ready.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
