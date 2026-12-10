import { autoIncrementOf, confirmTyped, isMetadataTable, parseArguments, quote, referencingForeignKeys, referencingRowCount, resolveTable, rowCount, runScript, sameStructure, structureOf, withForeignKeyChecksDisabled, REQUIRED_DATABASE } from './db-maintenance.js';

// Usage: npm run db:truncate:table -- <table_name> [--dry-run]
void runScript(async (connection) => {
  const table = await resolveTable(connection, parseArguments().positional[0]);
  if (isMetadataTable(table)) throw new Error('Refusing to truncate the migration history table; use db:drop:all to start from scratch');

  const incoming = (await referencingForeignKeys(connection, table)).filter((ref) => ref.childTable !== table);
  const blockers: string[] = [];
  for (const ref of incoming) {
    const referencing = await referencingRowCount(connection, ref);
    if (referencing > 0) blockers.push(`${ref.childTable}.${ref.columns.join('+')} (${ref.constraint}): ${referencing} row(s) reference this table`);
  }
  const before = await structureOf(connection, table);
  const rows = await rowCount(connection, table);
  console.log(`Table: ${table} | rows: ${rows} | AUTO_INCREMENT: ${await autoIncrementOf(connection, table) ?? 'n/a'}`);
  console.log(`Referenced by: ${incoming.map((ref) => `${ref.childTable}.${ref.constraint}`).join(', ') || 'no other table'}`);
  if (blockers.length > 0) throw new Error(`Refusing: truncating would leave orphaned records.\n  ${blockers.join('\n  ')}\nTruncate or empty the referencing tables first.`);

  if (parseArguments().dryRun) { console.log('\nDry run: checks passed, nothing was changed.'); return; }
  await confirmTyped(`TRUNCATE ${REQUIRED_DATABASE}.${table}`);

  // InnoDB rejects TRUNCATE on any FK-referenced table even when the children are empty (verified above), so checks are
  // disabled only for this statement on this connection and restored in a finally block.
  const run = () => connection.query(`TRUNCATE TABLE ${quote(table)}`);
  try {
    await (incoming.length > 0 ? withForeignKeyChecksDisabled(connection, run) : run());
  } catch (error) {
    const remaining = await rowCount(connection, table).catch(() => 'unknown');
    throw new Error(`TRUNCATE failed (${error instanceof Error ? error.message : 'unknown error'}); rows now in table: ${remaining}`);
  }

  let next = await autoIncrementOf(connection, table);
  if (next !== null && next !== 1) { await connection.query(`ALTER TABLE ${quote(table)} AUTO_INCREMENT = 1`); next = await autoIncrementOf(connection, table); }
  const after = await structureOf(connection, table);
  const remaining = await rowCount(connection, table);
  if (remaining !== 0) throw new Error(`Verification failed: ${remaining} row(s) remain`);
  if (next !== null && next !== 1) throw new Error(`Verification failed: AUTO_INCREMENT is ${next}`);
  if (!sameStructure(before, after)) throw new Error('Verification failed: triggers, foreign keys or indexes changed');
  console.log(`\nOK: ${table} truncated (${rows} row(s) removed). AUTO_INCREMENT=${next ?? 'n/a'}; triggers=${after.triggers}, foreign keys=${after.foreignKeys}, indexes=${after.indexes} preserved.`);
});
