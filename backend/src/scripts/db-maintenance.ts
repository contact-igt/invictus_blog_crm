import { createInterface } from 'node:readline/promises';
import mysql, { type Connection, type RowDataPacket } from 'mysql2/promise';
import { env } from '../config/environment.js';

// Shared guard rails for the destructive local-database maintenance scripts
// (truncate-table, truncate-all-tables, drop-table, drop-all-tables).

export const REQUIRED_DATABASE = 'invictus_blog_crm';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1'];

export const quote = (identifier: string): string => `\`${identifier.replaceAll('`', '``')}\``;
export const isMetadataTable = (name: string): boolean => name.toLowerCase() === 'sequelizemeta';

export interface ForeignKeyRef { childTable: string; constraint: string; columns: string[] }
export interface TableStructure { triggers: number; foreignKeys: number; indexes: number }

/** Throws unless the configured target is the local Invictus Blog CRM database. */
export function assertLocalInvictusTarget(): void {
  if (env.APP_STAGE !== 'local') throw new Error(`Refusing to run: APP_STAGE must be "local" (found "${env.APP_STAGE}")`);
  if (env.DB_NAME !== REQUIRED_DATABASE) throw new Error(`Refusing to run: database must be "${REQUIRED_DATABASE}"`);
  if (!LOCAL_HOSTS.includes(env.DB_HOST)) throw new Error('Refusing to run: database host must be local');
}

/** Opens ONE dedicated connection (so session-level FOREIGN_KEY_CHECKS applies to every statement) after verifying the target. */
export async function connectGuarded(): Promise<Connection> {
  assertLocalInvictusTarget();
  const connection = await mysql.createConnection({ host: env.DB_HOST, port: env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME });
  try {
    const [rows] = await connection.query<RowDataPacket[]>('SELECT DATABASE() AS db, VERSION() AS version');
    if (rows[0]?.db !== REQUIRED_DATABASE) throw new Error('Refusing to run: connected database does not match the expected target');
    console.log(`Target: ${env.APP_STAGE} | ${env.DB_HOST}:${env.DB_PORT} | database "${rows[0].db}" | ${rows[0].version}`);
    return connection;
  } catch (error) {
    await connection.end().catch(() => undefined);
    throw error;
  }
}

async function rows<T extends RowDataPacket>(connection: Connection, sql: string, params: unknown[] = []): Promise<T[]> {
  const [result] = await connection.query<T[]>(sql, params);
  return result;
}

export async function listBaseTables(connection: Connection): Promise<string[]> {
  const result = await rows(connection, "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE' ORDER BY TABLE_NAME");
  return result.map((row) => String(row.name));
}

export async function assertNoViews(connection: Connection): Promise<void> {
  const views = await rows(connection, "SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE <> 'BASE TABLE'");
  if (views.length > 0) throw new Error(`Refusing to run: the database contains non-table objects (${views.map((v) => v.name).join(', ')})`);
}

/** Validates a CLI table name against real metadata and returns the actual name. */
export async function resolveTable(connection: Connection, requested: string | undefined): Promise<string> {
  if (!requested) throw new Error('A table name argument is required');
  const tables = await listBaseTables(connection);
  const match = tables.find((table) => table === requested) ?? tables.find((table) => table.toLowerCase() === requested.toLowerCase());
  if (!match) throw new Error(`Unknown table "${requested}". Existing tables: ${tables.join(', ') || '(none)'}`);
  return match;
}

export async function referencingForeignKeys(connection: Connection, table: string): Promise<ForeignKeyRef[]> {
  const result = await rows(connection,
    `SELECT TABLE_NAME AS child, CONSTRAINT_NAME AS name, GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) AS cols
       FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = ?
      GROUP BY TABLE_NAME, CONSTRAINT_NAME ORDER BY TABLE_NAME, CONSTRAINT_NAME`, [table]);
  return result.map((row) => ({ childTable: String(row.child), constraint: String(row.name), columns: String(row.cols).split(',') }));
}

export async function rowCount(connection: Connection, table: string): Promise<number> {
  return Number((await rows(connection, `SELECT COUNT(*) AS total FROM ${quote(table)}`))[0]?.total ?? 0);
}

/** Rows in `childTable` whose FK columns are all non-NULL, i.e. rows that currently reference a parent. */
export async function referencingRowCount(connection: Connection, ref: ForeignKeyRef): Promise<number> {
  const condition = ref.columns.map((column) => `${quote(column)} IS NOT NULL`).join(' AND ');
  return Number((await rows(connection, `SELECT COUNT(*) AS total FROM ${quote(ref.childTable)} WHERE ${condition}`))[0]?.total ?? 0);
}

export async function autoIncrementOf(connection: Connection, table: string): Promise<number | null> {
  const result = await rows(connection, 'SELECT AUTO_INCREMENT AS next FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?', [table]);
  const value = result[0]?.next;
  return value === null || value === undefined ? null : Number(value);
}

export async function structureOf(connection: Connection, table: string): Promise<TableStructure> {
  const count = async (sql: string) => Number((await rows(connection, sql, [table]))[0]?.total ?? 0);
  return {
    triggers: await count('SELECT COUNT(*) AS total FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND EVENT_OBJECT_TABLE = ?'),
    foreignKeys: await count("SELECT COUNT(*) AS total FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = ? AND CONSTRAINT_TYPE = 'FOREIGN KEY'"),
    indexes: await count('SELECT COUNT(DISTINCT INDEX_NAME) AS total FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?')
  };
}

export const sameStructure = (a: TableStructure, b: TableStructure): boolean => a.triggers === b.triggers && a.foreignKeys === b.foreignKeys && a.indexes === b.indexes;

/** Runs `action` with FOREIGN_KEY_CHECKS=0 on this connection and always restores (and verifies) it afterwards. */
export async function withForeignKeyChecksDisabled<T>(connection: Connection, action: () => Promise<T>): Promise<T> {
  await connection.query('SET FOREIGN_KEY_CHECKS = 0');
  try {
    return await action();
  } finally {
    await connection.query('SET FOREIGN_KEY_CHECKS = 1');
    const state = await rows(connection, 'SELECT @@FOREIGN_KEY_CHECKS AS enabled');
    if (Number(state[0]?.enabled) !== 1) throw new Error('FOREIGN_KEY_CHECKS could not be restored on this connection');
  }
}

export function parseArguments(): { positional: string[]; dryRun: boolean } {
  const args = process.argv.slice(2);
  return { positional: args.filter((arg) => !arg.startsWith('--')), dryRun: args.includes('--dry-run') };
}

/** Typed confirmation. Requires an interactive terminal; nothing destructive can run from a pipe or CI. */
export async function confirmTyped(expected: string): Promise<void> {
  if (!process.stdin.isTTY) throw new Error('Typed confirmation requires an interactive terminal; nothing was changed');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`\nType exactly "${expected}" to continue: `);
    if (answer.trim() !== expected) throw new Error('Confirmation did not match; nothing was changed');
  } finally {
    rl.close();
  }
}

/** Runs a script body, always closes the connection and converts any failure to a non-zero exit code. */
export async function runScript(body: (connection: Connection) => Promise<void>): Promise<void> {
  let connection: Connection | undefined;
  try {
    connection = await connectGuarded();
    await body(connection);
  } catch (error) {
    console.error(`\nFAILED: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  } finally {
    if (connection) await connection.end().catch(() => { process.exitCode = 1; });
  }
}
