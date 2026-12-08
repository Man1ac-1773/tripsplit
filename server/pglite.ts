// In-process Postgres (PGlite) for local development and tests only.
import { PGlite } from '@electric-sql/pglite';
import { migrate, type Db } from './db.js';

/** In-process Postgres for local dev and tests. */
export async function pgliteDb(): Promise<Db> {
  const pg = new PGlite();
  const db: Db = {
    query: async <T>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows,
    tx: (statements) =>
      pg.transaction(async (t) => {
        const out: Record<string, unknown>[][] = [];
        for (const s of statements) out.push((await t.query<Record<string, unknown>>(s.text, s.params ?? [])).rows);
        return out;
      }),
  };
  await migrate(db);
  return db;
}

