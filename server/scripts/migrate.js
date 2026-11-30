// M1 — run database migrations with the app's own config.
//   npm run migrate            -> up (all pending)
//   npm run migrate -- down    -> roll back the last migration
//   npm run migrate -- down 3  -> roll back three
// New migration file:  npm run migrate:create -- m2-add-voter-phone
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runner } from 'node-pg-migrate';
import config from '../src/core/config.js';

export async function migrate({ direction = 'up', count, databaseUrl = config.db.url, log } = {}) {
  const isPglite = databaseUrl?.includes('pglite') || process.env.USE_PGLITE === 'true';

  if (isPglite) {
    const { getPgliteInstance } = await import('../src/core/db.js');
    const db = await getPgliteInstance();
    const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

    await db.exec(`
      CREATE TABLE IF NOT EXISTS pgmigrations (
        id serial PRIMARY KEY,
        name varchar(255) NOT NULL UNIQUE,
        run_on timestamp NOT NULL DEFAULT now()
      )
    `);

    const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();
    for (const file of files) {
      const { rows } = await db.query('SELECT 1 FROM pgmigrations WHERE name = $1', [file]);
      if (rows.length === 0) {
        log?.(`Migrating ${file}...`);
        const content = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
        const upSql = content.split('-- Down Migration')[0];
        await db.exec(upSql);
        await db.query('INSERT INTO pgmigrations (name) VALUES ($1)', [file]);
        log?.(`Migrated ${file}`);
      }
    }
    return;
  }

  return runner({
    databaseUrl: {
      connectionString: databaseUrl,
      ssl: config.db.ssl ? { rejectUnauthorized: false } : undefined,
    },
    dir: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations'),
    migrationsTable: 'pgmigrations',
    direction,
    count: count ?? (direction === 'down' ? 1 : Infinity),
    log: log ?? ((msg) => console.log(msg)),
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [direction = 'up', count] = process.argv.slice(2);
  if (!['up', 'down'].includes(direction)) {
    console.error('Usage: npm run migrate -- [up|down] [count]');
    process.exit(1);
  }
  migrate({ direction, count: count ? Number(count) : undefined })
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
