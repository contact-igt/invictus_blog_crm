import { assertNoViews, autoIncrementOf, confirmTyped, isMetadataTable, listBaseTables, parseArguments, quote, rowCount, runScript, sameStructure, structureOf, withForeignKeyChecksDisabled, REQUIRED_DATABASE, type TableStructure } from './db-maintenance.js';

// Usage: npm run db:truncate:all [-- --dry-run]
void runScript(async (connection) => {
  await assertNoViews(connection);
  const all = await listBaseTables(connection);
  const metadata = all.filter(isMetadataTable);
  const tables = all.filter((table) => !isMetadataTable(table));
  if (tables.length === 0) throw new Error('No application tables found');

  const metaBefore = await Promise.all(metadata.map((name) => rowCount(connection, name)));
  const structures = new Map<string, TableStructure>();
  console.log(`\nTables to truncate (${tables.length}); migration history is preserved (${metadata.join(', ') || 'none'}: ${metaBefore.join(', ') || '0'} record(s)):`);
  for (const table of tables) {
    structures.set(table, await structureOf(connection, table));
    console.log(`  - ${table}: ${await rowCount(connection, table)} row(s)`);
  }
  if (parseArguments().dryRun) { console.log('\nDry run: nothing was changed.'); return; }
  await confirmTyped(`TRUNCATE ALL ${REQUIRED_DATABASE}`);

  const done: string[] = [];
  let failure: string | undefined;
  await withForeignKeyChecksDisabled(connection, async () => {
    for (const table of tables) {
      try {
        await connection.query(`TRUNCATE TABLE ${quote(table)}`);
        done.push(table);
      } catch (error) {
        failure = `${table}: ${error instanceof Error ? error.message : 'unknown error'}`;
        return; // stop at the first failure; DDL is not transactional, so report exactly what happened
      }
    }
  });
  if (failure) {
    const untouched = tables.filter((table) => !done.includes(table) && !failure!.startsWith(`${table}:`));
    throw new Error(`Stopped at ${failure}\n  truncated: ${done.join(', ') || 'none'}\n  untouched: ${untouched.join(', ') || 'none'}\nThe database is PARTIALLY truncated.`);
  }

  const problems: string[] = [];
  for (const table of tables) {
    const next = await autoIncrementOf(connection, table);
    if (next !== null && next !== 1) { await connection.query(`ALTER TABLE ${quote(table)} AUTO_INCREMENT = 1`); }
    if ((await rowCount(connection, table)) !== 0) problems.push(`${table}: rows remain`);
    const after = await autoIncrementOf(connection, table);
    if (after !== null && after !== 1) problems.push(`${table}: AUTO_INCREMENT=${after}`);
    if (!sameStructure(structures.get(table)!, await structureOf(connection, table))) problems.push(`${table}: structure changed`);
  }
  const metaAfter = await Promise.all(metadata.map((name) => rowCount(connection, name)));
  if (metaAfter.join() !== metaBefore.join()) problems.push('migration history changed');
  if (problems.length > 0) throw new Error(`Verification failed:\n  ${problems.join('\n  ')}`);
  console.log(`\nOK: ${done.length} table(s) truncated, AUTO_INCREMENT reset, structures preserved, migration history intact (${metaAfter.join(', ')} record(s)).`);
});
