import type {Pool} from "pg";

/**
 * Versioned, forward-only migrations.
 *
 * Safe to run from several places at once (the production build, then the first
 * private request of each new instance as a fallback):
 * - every migration runs in its own transaction, so a failure leaves no partial DDL;
 * - that transaction first takes `pg_advisory_xact_lock`, a lock that lives
 *   exactly as long as the transaction. Session locks (`pg_advisory_lock`) are not
 *   reliable through the Supabase pooler in transaction mode, transaction locks are;
 * - after acquiring the lock the runner re-reads schema_migrations, so a second
 *   deploy that waited for the first one skips what is already applied;
 * - tables are created unqualified, in the role's schema (`employee_routes` in
 *   production). With `forbidPublicSchema` the runner refuses to run when that
 *   resolves to `public`, the schema shared with another application.
 */
export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export interface MigrationOptions {
  migrations?: readonly Migration[];
  /** Production: refuse to touch the shared `public` schema. */
  forbidPublicSchema?: boolean;
}

export interface MigrationResult {
  applied: number[];
  alreadyApplied: number[];
}

/** Arbitrary constant shared by every runner of this application ("ERMG"). */
export const MIGRATION_LOCK_KEY = 0x45524d47;

export class MigrationError extends Error {
  constructor(public readonly migration: Pick<Migration, "version" | "name">, cause: unknown) {
    super(`Migration ${migration.version} (${migration.name}) failed: ${cause instanceof Error ? cause.message : String(cause)}`, {cause});
    this.name = "MigrationError";
  }
}

export class MigrationSafetyError extends Error {
  constructor(schema: string) {
    super(`Refusing to migrate: the current schema is "${schema}". Migrations must run in the application's own schema (employee_routes).`);
    this.name = "MigrationSafetyError";
  }
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "initial tenancy schema",
    sql: `
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        google_subject TEXT NOT NULL UNIQUE,
        email TEXT NOT NULL,
        name TEXT NOT NULL,
        avatar_url TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS organizations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS memberships (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK (role IN ('ADMIN', 'OPERATOR')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (user_id, organization_id)
      );

      CREATE TABLE IF NOT EXISTS employees (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        address TEXT NOT NULL,
        phone TEXT NOT NULL,
        latitude DOUBLE PRECISION NOT NULL CHECK (latitude >= -90 AND latitude <= 90),
        longitude DOUBLE PRECISION NOT NULL CHECK (longitude >= -180 AND longitude <= 180),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS memberships_organization_id_idx ON memberships(organization_id);
      CREATE INDEX IF NOT EXISTS employees_organization_id_idx ON employees(organization_id);
      CREATE INDEX IF NOT EXISTS employees_organization_id_name_idx ON employees(organization_id, name);
    `,
  },
];

const CREATE_CONTROL_TABLE = "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW())";

async function appliedVersions(pool: Pool): Promise<Set<number> | undefined> {
  try {
    const result = await pool.query<{version: number}>("SELECT version FROM schema_migrations");
    return new Set(result.rows.map((row) => row.version));
  } catch (error) {
    if ((error as {code?: string}).code === "42P01") return undefined; // control table does not exist yet
    throw error;
  }
}

export async function runPostgresMigrations(pool: Pool, options: MigrationOptions = {}): Promise<MigrationResult> {
  const list = [...(options.migrations ?? MIGRATIONS)].sort((a, b) => a.version - b.version);
  const result: MigrationResult = {applied: [], alreadyApplied: []};
  // Fast path for every cold start once the build has migrated: one SELECT, no lock.
  const known = await appliedVersions(pool);
  const pending = list.filter((migration) => !known?.has(migration.version));
  result.alreadyApplied.push(...list.filter((migration) => known?.has(migration.version)).map((migration) => migration.version));
  if (pending.length === 0) return result;

  for (const migration of pending) {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [MIGRATION_LOCK_KEY]);
      if (options.forbidPublicSchema) {
        const schema = (await client.query<{schema: string | null}>("SELECT current_schema() AS schema")).rows[0]?.schema ?? "public";
        if (schema === "public") throw new MigrationSafetyError(schema);
      }
      await client.query(CREATE_CONTROL_TABLE);
      const done = await client.query("SELECT 1 FROM schema_migrations WHERE version = $1", [migration.version]);
      if (done.rowCount) {
        await client.query("COMMIT");
        result.alreadyApplied.push(migration.version);
        continue;
      }
      try {
        await client.query(migration.sql);
      } catch (error) {
        throw new MigrationError(migration, error);
      }
      await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [migration.version]);
      await client.query("COMMIT");
      result.applied.push(migration.version);
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
  return result;
}
