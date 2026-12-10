import { assertNoViews, confirmTyped, listBaseTables, parseArguments, quote, rowCount, runScript, withForeignKeyChecksDisabled, REQUIRED_DATABASE } from './db-maintenance.js';

// Usage: npm run db:drop:all [-- --dry-run]   (afterwards: npm run db:migrate)
void runScript(async (connection) => {
  await assertNoViews(connection);
  const tables = await listBaseTables(connection);
  if (tables.length === 0) { console.log('Database has no tables; it is already ready for db:migrate.'); return; }
  console.log(`\nTables to DROP, including migration history (${tables.length}):`);
  for (const table of tables) console.log(`  - ${table}: ${await rowCount(connection, table)} row(s)`);
  if (parseArguments().dryRun) { console.log('\nDry run: nothing was changed.'); return; }
  await confirmTyped(`DROP ALL ${REQUIRED_DATABASE}`);

  const dropped: string[] = [];
  let failure: string | undefined;
  await withForeignKeyChecksDisabled(connection, async () => {
    for (const table of tables) {
      try {
        await connection.query(`DROP TABLE ${quote(table)}`);
        dropped.push(table);
      } catch (error) {
        failure = `${table}: ${error instanceof Error ? error.message : 'unknown error'}`;
        return;
      }
    }
  });
  if (failure) {
    const remaining = await listBaseTables(connection).catch(() => ['(unknown)']);
    throw new Error(`Stopped at ${failure}\n  dropped: ${dropped.join(', ') || 'none'}\n  still present: ${remaining.join(', ')}\nThe database is PARTIALLY dropped; re-run db:drop:all to finish.`);
  }
  const left = await listBaseTables(connection);
  if (left.length > 0) throw new Error(`Verification failed: tables remain: ${left.join(', ')}`);
  console.log(`\nOK: ${dropped.length} table(s) dropped. The database "${REQUIRED_DATABASE}" is empty and ready for: npm run db:migrate`);
});
