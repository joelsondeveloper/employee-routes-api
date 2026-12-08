import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {after, test} from "node:test";
import pg from "pg";
import {main as migrateCli} from "../../scripts/migrate.js";
import {MIGRATIONS, MigrationError, MigrationSafetyError, runPostgresMigrations, type Migration} from "./postgres-migrations.js";

// Real PostgreSQL: CI provides TEST_DATABASE_URL (a service container); without it
// these tests are skipped, never failed. Every test works in its own throwaway schema.
const url = process.env.TEST_DATABASE_URL;
const admin = url ? new pg.Pool({connectionString: url, max: 2}) : undefined;
const pools: pg.Pool[] = [];
const schemas: string[] = [];

after(async () => {
  await Promise.all(pools.map((pool) => pool.end()));
  for (const schema of schemas) await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await admin?.end();
});

async function isolatedPool(): Promise<{pool: pg.Pool; schema: string}> {
  const schema = `mig_${randomBytes(4).toString("hex")}`;
  await admin!.query(`CREATE SCHEMA ${schema}`);
  schemas.push(schema);
  const pool = new pg.Pool({connectionString: url, max: 4, options: `-c search_path=${schema}`});
  pools.push(pool);
  return {pool, schema};
}

async function tablesIn(schema: string): Promise<string[]> {
  const result = await admin!.query<{name: string}>("SELECT table_name AS name FROM information_schema.tables WHERE table_schema = $1 ORDER BY 1", [schema]);
  return result.rows.map((row) => row.name);
}

const skip = url ? false : "TEST_DATABASE_URL not set (runs in CI)";

test("from scratch: every migration is applied in the role's schema, never in public", {skip}, async () => {
  const publicBefore = await tablesIn("public");
  const {pool, schema} = await isolatedPool();
  const result = await runPostgresMigrations(pool, {forbidPublicSchema: true});
  assert.deepEqual(result.applied, MIGRATIONS.map((migration) => migration.version));
  assert.deepEqual(await tablesIn(schema), ["employees", "memberships", "organizations", "schema_migrations", "users"]);
  assert.deepEqual(await tablesIn("public"), publicBefore, "public untouched");
});

test("running twice applies nothing the second time", {skip}, async () => {
  const {pool} = await isolatedPool();
  await runPostgresMigrations(pool);
  const second = await runPostgresMigrations(pool);
  assert.deepEqual(second.applied, []);
  assert.deepEqual(second.alreadyApplied, MIGRATIONS.map((migration) => migration.version));
});

test("two deploys migrating at the same time apply each version exactly once", {skip}, async () => {
  const {pool, schema} = await isolatedPool();
  const slow: Migration[] = [{version: 1, name: "slow", sql: "SELECT pg_sleep(0.3); CREATE TABLE slow_table (id int)"}, {version: 2, name: "next", sql: "CREATE TABLE next_table (id int)"}];
  const [a, b] = await Promise.all([runPostgresMigrations(pool, {migrations: slow}), runPostgresMigrations(pool, {migrations: slow})]);
  assert.deepEqual([...a.applied, ...b.applied].sort(), [1, 2], "each version applied by exactly one runner");
  const rows = await admin!.query(`SELECT version FROM ${schema}.schema_migrations ORDER BY version`);
  assert.deepEqual(rows.rows.map((row) => row.version), [1, 2]);
});

test("a failing migration rolls back completely and names itself; earlier ones stay", {skip}, async () => {
  const {pool, schema} = await isolatedPool();
  const broken: Migration[] = [
    {version: 1, name: "ok", sql: "CREATE TABLE first_table (id int)"},
    {version: 2, name: "broken", sql: "CREATE TABLE half_done (id int); SELECT * FROM missing_table"},
  ];
  await assert.rejects(runPostgresMigrations(pool, {migrations: broken}), (error: unknown) => {
    assert.ok(error instanceof MigrationError);
    assert.equal(error.migration.version, 2);
    return true;
  });
  assert.deepEqual(await tablesIn(schema), ["first_table", "schema_migrations"], "no half-applied DDL from version 2");
  const rows = await admin!.query(`SELECT version FROM ${schema}.schema_migrations`);
  assert.deepEqual(rows.rows.map((row) => row.version), [1]);
});

test("the production guard refuses to run in the shared public schema", {skip}, async () => {
  const pool = new pg.Pool({connectionString: url, max: 1, options: "-c search_path=public"});
  pools.push(pool);
  const marker: Migration[] = [{version: 1, name: "must not run", sql: "CREATE TABLE must_not_exist_in_public (id int)"}];
  await assert.rejects(runPostgresMigrations(pool, {migrations: marker, forbidPublicSchema: true}), MigrationSafetyError);
  assert.ok(!(await tablesIn("public")).includes("must_not_exist_in_public"));
});

// --- The build step (scripts/migrate.ts), no database needed -------------------

const productionEnv = {
  NODE_ENV: "production",
  VERCEL_ENV: "production",
  DATABASE_CA_CERT: "-----BEGIN CERTIFICATE-----\nMIIBfake\n-----END CERTIFICATE-----",
  GOOGLE_CLIENT_ID: "c.apps.googleusercontent.com",
  SESSION_SECRET: "x".repeat(40),
  LOCATIONIQ_API_KEY: "k",
};

test("build step: previews never touch the database", async () => {
  assert.equal(await migrateCli({...productionEnv, VERCEL_ENV: "preview", DATABASE_URL: "postgresql://u:p@127.0.0.1:1/db"}, []), 0);
});

test("build step: a database that is down does not fail the build", async () => {
  assert.equal(await migrateCli({...productionEnv, DATABASE_URL: "postgresql://u:p@127.0.0.1:1/db"}, []), 0);
});

test("build step: an invalid production configuration stops the deploy", async () => {
  assert.equal(await migrateCli({...productionEnv, DATABASE_URL: "postgresql://u:p@127.0.0.1:1/db", SESSION_SECRET: "short"}, []), 1);
});

test("build step: a migration error stops the deploy", {skip}, async () => {
  // The real CLI against a schema where version 1 cannot be applied: a pre-existing
  // "users" table without an id column makes the memberships foreign key fail.
  const {schema} = await isolatedPool();
  await admin!.query(`CREATE TABLE ${schema}.users (legacy int)`);
  const target = new URL(url!);
  target.searchParams.set("options", `-c search_path=${schema}`);
  assert.equal(await migrateCli({NODE_ENV: "development", DATABASE_URL: target.toString(), LOCATIONIQ_API_KEY: "k"}, ["--local"]), 1);
  assert.deepEqual(await tablesIn(schema), ["users"], "the failed migration left nothing behind");
});
