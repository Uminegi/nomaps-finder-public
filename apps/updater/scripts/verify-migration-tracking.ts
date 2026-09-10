import * as path from 'node:path';
import { createDbClient, readMigrationFiles } from '@nomaps/db';

async function main() {
  const dbClient = createDbClient();
  try {
    const migrationsFolder = path.resolve('packages/db/drizzle');
    const localMigrations = readMigrationFiles({ migrationsFolder });

    console.log('--- Local Drizzle Migrations ---');
    for (let i = 0; i < localMigrations.length; i++) {
      const m = localMigrations[i];
      console.log(`[${i}] folderMillis: ${m.folderMillis}, sqlCount: ${m.sql.length}`);
    }

    console.log('\n--- Supabase drizzle.__drizzle_migrations ---');
    const dbMigrations = await dbClient.sql`
      SELECT id, hash, created_at
      FROM drizzle.__drizzle_migrations
      ORDER BY id ASC;
    `;
    for (const r of dbMigrations) {
      console.log(`[DB id=${r.id}] created_at: ${r.created_at}`);
    }

    if (dbMigrations.length > 0 && localMigrations.length > 0) {
      const db0 = dbMigrations[0];
      const local0 = localMigrations[0];
      const matchHash = db0.hash === local0.hash;
      const matchTime = Number(db0.created_at) === local0.folderMillis;
      console.log(`\n0000 Verification:`);
      console.log(`- Hash matches exactly: ${matchHash}`);
      console.log(`- Created_at matches folderMillis: ${matchTime} (db=${db0.created_at}, local=${local0.folderMillis})`);
    }

    console.log('\n--- Schema Columns Verification for 0001 & 0002 ---');
    const cols = await dbClient.sql`
      SELECT column_name, is_nullable, data_type
      FROM information_schema.columns
      WHERE table_name = 'events' AND column_name IN ('official_description', 'validation_result')
      ORDER BY column_name ASC;
    `;
    for (const c of cols) {
      console.log(`- Column "${c.column_name}": is_nullable=${c.is_nullable}, data_type=${c.data_type}`);
    }
  } finally {
    await dbClient.sql.end();
  }
}

main().catch((err) => {
  console.error('Error:', err);
  process.exit(1);
});
