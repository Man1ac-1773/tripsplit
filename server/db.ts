// Database adapter. Production uses Neon's serverless HTTP driver (Postgres).
// Local development and tests inject PGlite via setDb() (see server/pglite.ts).

export interface Statement {
  text: string;
  params?: unknown[];
}

export interface Db {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
  /** Run statements atomically in one transaction; returns rows per statement. */
  tx(statements: Statement[]): Promise<Record<string, unknown>[][]>;
}

const SCHEMA: string[] = [
  `CREATE TABLE IF NOT EXISTS trips (
    id text PRIMARY KEY,
    name text NOT NULL,
    origin text NOT NULL,
    destination text NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    currency text NOT NULL,
    join_code text NOT NULL UNIQUE,
    status text NOT NULL DEFAULT 'active',
    budget bigint,
    version bigint NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz,
    is_demo boolean NOT NULL DEFAULT false,
    CONSTRAINT trips_dates_check CHECK (end_date >= start_date)
  )`,
  `CREATE TABLE IF NOT EXISTS members (
    id text PRIMARY KEY,
    trip_id text NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    name text NOT NULL,
    role text NOT NULL,
    token_hash text UNIQUE,
    joined_at timestamptz NOT NULL,
    left_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS members_trip_idx ON members(trip_id)`,
  `CREATE TABLE IF NOT EXISTS stops (
    id text PRIMARY KEY,
    trip_id text NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    name text NOT NULL,
    position double precision NOT NULL,
    arrive_at timestamptz,
    depart_at timestamptz,
    notes text NOT NULL DEFAULT '',
    mode_to_next text,
    version int NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT stops_times_check CHECK (arrive_at IS NULL OR depart_at IS NULL OR depart_at >= arrive_at)
  )`,
  `CREATE INDEX IF NOT EXISTS stops_trip_idx ON stops(trip_id)`,
  `ALTER TABLE stops ADD COLUMN IF NOT EXISTS lat double precision, ADD COLUMN IF NOT EXISTS lng double precision`,
  `CREATE TABLE IF NOT EXISTS expenses (
    id text PRIMARY KEY,
    trip_id text NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    title text NOT NULL,
    amount bigint NOT NULL CHECK (amount > 0),
    category text NOT NULL,
    spent_at timestamptz NOT NULL,
    paid_by text NOT NULL REFERENCES members(id),
    split_type text NOT NULL,
    shares jsonb NOT NULL,
    is_fixed boolean NOT NULL DEFAULT false,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    version int NOT NULL DEFAULT 1
  )`,
  `CREATE INDEX IF NOT EXISTS expenses_trip_idx ON expenses(trip_id)`,
  `CREATE TABLE IF NOT EXISTS payments (
    id text PRIMARY KEY,
    trip_id text NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    from_id text NOT NULL REFERENCES members(id),
    to_id text NOT NULL REFERENCES members(id),
    amount bigint NOT NULL CHECK (amount > 0),
    paid_at timestamptz NOT NULL DEFAULT now(),
    created_by text NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS payments_trip_idx ON payments(trip_id)`,
  `CREATE TABLE IF NOT EXISTS activity (
    id bigserial PRIMARY KEY,
    trip_id text NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    member_id text,
    text text NOT NULL,
    at timestamptz NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS activity_trip_idx ON activity(trip_id, id DESC)`,
];

export async function migrate(db: Db): Promise<void> {
  for (const text of SCHEMA) await db.query(text);
}

async function neonDb(url: string): Promise<Db> {
  const { neon } = await import('@neondatabase/serverless');
  const sql = neon(url);
  return {
    query: async <T>(text: string, params: unknown[] = []) => (await sql.query(text, params)) as T[],
    tx: async (statements) =>
      (await sql.transaction(statements.map((s) => sql.query(s.text, s.params ?? [])))) as Record<
        string,
        unknown
      >[][],
  };
}

let instance: Promise<Db> | null = null;

/** Use a specific database (tests and local dev). */
export function setDb(db: Db): void {
  instance = Promise.resolve(db);
}

/** Lazily connect and run idempotent migrations once per process. */
export function getDb(): Promise<Db> {
  if (!instance) {
    instance = (async () => {
      const url = process.env.DATABASE_URL;
      if (!url) throw new Error('DATABASE_URL is not configured');
      const db = await neonDb(url);
      await migrate(db);
      return db;
    })();
    instance.catch(() => {
      instance = null;
    });
  }
  return instance;
}
