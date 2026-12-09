'use strict';

// Kept outside src/database/migrations so sequelize-cli never treats it as a migration.
const DEFAULT_META_TABLE = 'SequelizeMeta';

// Exact application tables expected immediately before the multi-tenant migration.
const EXPECTED_PRE_TENANT_TABLES = Object.freeze([
  'admin_sessions', 'admin_users', 'audit_logs', 'blog_feedback', 'blog_versions', 'blogs',
  'custom_template_versions', 'custom_templates', 'media_assets', 'newsletter_campaigns',
  'newsletter_deliveries', 'newsletter_subscribers', 'newsletter_worker_heartbeats', 'system_settings'
]);

// MariaDB on case-insensitive filesystems (lower_case_table_names=1/2) reports "sequelizemeta".
function isMetadataTable(tableName, configuredName = DEFAULT_META_TABLE) {
  const normalized = String(typeof tableName === 'object' && tableName !== null ? tableName.tableName ?? tableName : tableName).toLowerCase();
  return normalized === String(configuredName || DEFAULT_META_TABLE).toLowerCase();
}

function partitionTables(tables, configuredName = DEFAULT_META_TABLE) {
  const normalized = tables.map((table) => String(typeof table === 'object' && table !== null ? table.tableName ?? table : table));
  return {
    metadataTables: normalized.filter((table) => isMetadataTable(table, configuredName)),
    applicationTables: normalized.filter((table) => !isMetadataTable(table, configuredName)).sort()
  };
}

// Throws unless the table inventory is exactly: expected application tables + one metadata table.
function assertPreTenantInventory(tables, configuredName = DEFAULT_META_TABLE) {
  const { metadataTables, applicationTables } = partitionTables(tables, configuredName);
  if (metadataTables.length !== 1) {
    throw new Error(`Refusing multi-tenant migration: expected exactly one migration metadata table, found ${metadataTables.length}`);
  }
  const expected = [...EXPECTED_PRE_TENANT_TABLES].sort();
  const missing = expected.filter((table) => !applicationTables.includes(table));
  const unexpected = applicationTables.filter((table) => !expected.includes(table));
  if (missing.length || unexpected.length) {
    throw new Error(`Refusing multi-tenant migration: application table inventory mismatch (missing: ${missing.join(', ') || 'none'}; unexpected: ${unexpected.join(', ') || 'none'})`);
  }
  return { metadataTable: metadataTables[0], applicationTables };
}

module.exports = { DEFAULT_META_TABLE, EXPECTED_PRE_TENANT_TABLES, isMetadataTable, partitionTables, assertPreTenantInventory };
