import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const nodeRequire = createRequire(import.meta.url);
const guards = nodeRequire('../src/database/migration-guards.cjs') as {
  EXPECTED_PRE_TENANT_TABLES: readonly string[];
  isMetadataTable: (name: unknown, configured?: string) => boolean;
  assertPreTenantInventory: (tables: unknown[], configured?: string) => { metadataTable: string; applicationTables: string[] };
};

const expected = [...guards.EXPECTED_PRE_TENANT_TABLES];

describe('multi-tenant migration inventory guard', () => {
  it('expects exactly the 14 historical application tables', () => {
    expect(expected).toHaveLength(14);
    expect(new Set(expected).size).toBe(14);
  });

  it.each(['SequelizeMeta', 'sequelizemeta', 'SEQUELIZEMETA'])('recognises the metadata table spelled %s', (name) => {
    expect(guards.isMetadataTable(name)).toBe(true);
    expect(guards.assertPreTenantInventory([...expected, name]).metadataTable).toBe(name);
  });

  it('does not treat the old underscore spelling or application tables as metadata', () => {
    expect(guards.isMetadataTable('sequelize_meta')).toBe(false);
    expect(guards.isMetadataTable('blogs')).toBe(false);
  });

  it('honours a configured metadata table name case-insensitively', () => {
    expect(guards.isMetadataTable('Custom_Meta', 'custom_meta')).toBe(true);
    expect(guards.assertPreTenantInventory([...expected, 'custom_meta'], 'Custom_Meta').metadataTable).toBe('custom_meta');
  });

  it('accepts table objects returned by some dialects', () => {
    expect(guards.assertPreTenantInventory([...expected.map((tableName) => ({ tableName })), { tableName: 'sequelizemeta' }]).metadataTable).toBe('sequelizemeta');
  });

  it('rejects an unexpected application table even when the count is 14', () => {
    const swapped = [...expected.slice(1), 'rogue_table', 'sequelizemeta'];
    expect(() => guards.assertPreTenantInventory(swapped)).toThrow(/missing: admin_sessions; unexpected: rogue_table/);
  });

  it('rejects extra tables (including the old underscore name) and a missing or duplicate metadata table', () => {
    expect(() => guards.assertPreTenantInventory([...expected, 'sequelizemeta', 'sequelize_meta'])).toThrow(/unexpected: sequelize_meta/);
    expect(() => guards.assertPreTenantInventory(expected)).toThrow(/exactly one migration metadata table/);
    expect(() => guards.assertPreTenantInventory([...expected, 'SequelizeMeta', 'sequelizemeta'])).toThrow(/exactly one migration metadata table/);
  });

  it('rejects clients tables already present', () => {
    expect(() => guards.assertPreTenantInventory([...expected, 'sequelizemeta', 'clients'])).toThrow(/unexpected: clients/);
  });
});
