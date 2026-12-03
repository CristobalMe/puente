/**
 * Minimal SQL migrator: applies migrations/NNN_*.sql in order, once each, inside a transaction.
 * Runs as the one-shot `migrate` service before `api` starts (same pattern as ROSS).
 */
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const here = dirname(fileURLToPath(import.meta.url));
// Works from scripts/ (tsx) and from dist/scripts/ (compiled).
const candidates = [join(here, "..", "migrations"), join(here, "..", "..", "migrations")];

export async function migrate(url: string, log = console.log) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    await client.query("SELECT pg_advisory_lock(4242)");
    let dir = candidates[0]!;
    for (const c of candidates) {
      try {
        await readdir(c);
        dir = c;
        break;
      } catch {
        /* try next */
      }
    }
    const files = (await readdir(dir)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
    const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name as string));
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = await readFile(join(dir, f), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [f]);
        await client.query("COMMIT");
        log(`migrated ${f}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(4242)").catch(() => {});
    await client.end();
  }
}

/** Creates the database named in `targetUrl` if it doesn't exist, connecting through `adminUrl`. */
export async function ensureDatabase(adminUrl: string, targetUrl: string, log = console.log) {
  const name = new URL(targetUrl).pathname.slice(1);
  if (!/^[\w-]+$/.test(name)) throw new Error(`bad database name: ${name}`);
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [name]);
    if (exists.rowCount === 0) {
      await client.query(`CREATE DATABASE "${name}"`);
      log(`created database ${name}`);
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const url = process.env.DATABASE_URL ?? "postgres://puente:puente@localhost:5432/puente";
  if (process.env.TEST_DATABASE_URL) await ensureDatabase(url, process.env.TEST_DATABASE_URL);
  await migrate(url);
}
