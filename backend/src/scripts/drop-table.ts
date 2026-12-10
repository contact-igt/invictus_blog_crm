import { confirmTyped, parseArguments, quote, referencingForeignKeys, resolveTable, rowCount, runScript, listBaseTables, REQUIRED_DATABASE } from './db-maintenance.js';

// Usage: npm run db:drop:table -- <table_name> [--dry-run]
void runScript(async (connection) => {
  const table = await resolveTable(connection, parseArguments().positional[0]);
  const dependents = (await referencingForeignKeys(connection, table)).filter((ref) => ref.childTable !== table);
  console.log(`Table: ${table} | rows: ${await rowCount(connection, table)}`);
  if (dependents.length > 0) {
    throw new Error(`Refusing: other tables hold foreign keys to "${table}":\n  ${dependents.map((ref) => `${ref.childTable}.${ref.columns.join('+')} (${ref.constraint})`).join('\n  ')}\nDrop or alter those first (or use db:drop:all).`);
  }
  console.log('No other table references it. Its own triggers, indexes and outgoing foreign keys are dropped with it.');
  if (parseArguments().dryRun) { console.log('\nDry run: checks passed, nothing was changed.'); return; }
  await confirmTyped(`DROP ${REQUIRED_DATABASE}.${table}`);

  try {
    await connection.query(`DROP TABLE ${quote(table)}`);
  } catch (error) {
    const stillThere = (await listBaseTables(connection).catch((): string[] => [])).includes(table);
    throw new Error(`DROP failed (${error instanceof Error ? error.message : 'unknown error'}); table ${stillThere ? 'still exists' : 'no longer exists - inspect the schema'}`);
  }
  if ((await listBaseTables(connection)).includes(table)) throw new Error('Verification failed: table still exists');
  console.log(`\nOK: ${table} dropped.`);
});
