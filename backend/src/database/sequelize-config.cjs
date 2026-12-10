require('dotenv').config();
require('dotenv').config({ path: '.env.test' }); // TEST_DB_* only; dotenv never overrides existing variables

const requestedStage = process.env.APP_STAGE || (process.env.NODE_ENV === 'production' ? 'production' : 'local');
const appStage = requestedStage === 'dev' ? 'development' : requestedStage === 'prod' ? 'production' : requestedStage;
const prefix = appStage.toUpperCase();
const stageValue = (key, fallback = '') => process.env[`${prefix}_${key}`] ?? process.env[key] ?? fallback;
const environment = process.env.NODE_ENV === 'test' ? 'test' : appStage === 'production' ? 'production' : 'development';

const selected = {
  DB_HOST: stageValue('DB_HOST', '127.0.0.1'),
  DB_PORT: stageValue('DB_PORT', '3306'),
  DB_NAME: stageValue('DB_NAME'),
  DB_USER: stageValue('DB_USER'),
  DB_PASSWORD: stageValue('DB_PASSWORD')
};

if (environment === 'production') {
  const required = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
  const missing = required.filter((key) => !selected[key]?.trim());
  if (missing.length > 0) {
    throw new Error(`Missing production database configuration: ${missing.join(', ')}`);
  }
}

const shared = {
  username: selected.DB_USER,
  password: selected.DB_PASSWORD,
  database: selected.DB_NAME,
  host: selected.DB_HOST,
  port: Number(selected.DB_PORT),
  dialect: 'mysql',
  dialectOptions: { charset: 'utf8mb4' },
  timezone: '+00:00',
  logging: false
};

const TEST_DATABASE_NAME = 'invictus_blog_crm_test';

// Test database settings come ONLY from TEST_DB_* (never the development or production variables) and are validated on access.
function testConfig() {
  const name = process.env.TEST_DB_NAME || '';
  const host = process.env.TEST_DB_HOST || '127.0.0.1';
  const user = process.env.TEST_DB_USER || '';
  if (name !== TEST_DATABASE_NAME) throw new Error('Refusing to use the test environment: TEST_DB_NAME must be exactly ' + TEST_DATABASE_NAME);
  if (!['localhost', '127.0.0.1'].includes(host)) throw new Error('Refusing to use the test environment: TEST_DB_HOST must be local');
  if (!user.startsWith('invictus_test')) throw new Error('Refusing to use the test environment: TEST_DB_USER must be the dedicated test user');
  return { ...shared, host, port: Number(process.env.TEST_DB_PORT || 3306), username: user, password: process.env.TEST_DB_PASSWORD || '', database: name };
}

// Production-changing sequelize-cli commands (db:migrate, db:migrate:undo, db:seed:all, ...) need explicit, per-command
// authorization: set ALLOW_PRODUCTION_DB_CHANGES to the exact production database name on that command only, e.g.
//   ALLOW_PRODUCTION_DB_CHANGES=<database name> APP_STAGE=production npm run db:migrate
// Never store it in .env. Destructive drops are refused for production outright, with or without authorization.
function productionConfig() {
  const command = process.argv.slice(2).find((arg) => /^(db|migration|seed|model):/.test(arg)) || '';
  if (/^db:(drop|create)$/.test(command) || command === 'db:migrate:undo:all') {
    throw new Error(`Refusing to run "${command}" against production.`);
  }
  if (command === 'db:migrate:status') return shared; // read-only: lists applied/pending migrations, changes nothing
  if (process.env.ALLOW_PRODUCTION_DB_CHANGES !== selected.DB_NAME) {
    throw new Error(
      'Refusing to change the production database without explicit authorization: set ALLOW_PRODUCTION_DB_CHANGES to the production database name for this command only.'
    );
  }
  return shared;
}

module.exports = {
  development: shared,
  get test() { return testConfig(); },
  get production() { return productionConfig(); }
};
