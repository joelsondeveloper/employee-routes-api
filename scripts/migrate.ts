// Runs the database migrations during the Vercel production build (vercel.json
// buildCommand). Exit codes decide whether the deploy goes ahead:
//
//   0  migrated, nothing to do, not a production build (previews never touch the
//      database), or the database is unreachable: the build must not fail because
//      Supabase is paused, the app migrates on its first private request instead.
//   1  a migration failed, the safety guard refused the `public` schema, or the
//      configuration is invalid: stop the deploy, the previous one keeps serving.
//
// Locally: `npm run migrate -- --local` (uses DATABASE_URL from the environment).
import {ConfigError, loadConfig} from "../src/config/config.js";
import {describeDatabaseError, isDatabaseUnavailableError} from "../src/database/database-gate.js";
import {createPostgresPool} from "../src/database/postgres-connection.js";
import {runPostgresMigrations} from "../src/database/postgres-migrations.js";

const TIMEOUT_MS = 60_000;

export async function main(env: NodeJS.ProcessEnv, args: string[]): Promise<number> {
  const local = args.includes("--local");
  if (env.VERCEL_ENV !== "production" && !local) {
    console.info("MIGRATIONS_SKIPPED", {reason: `not a production build (VERCEL_ENV=${env.VERCEL_ENV ?? "unset"})`});
    return 0;
  }
  let config;
  try {
    ({config} = loadConfig(env));
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error("MIGRATIONS_CONFIGURATION_ERROR", {problems: error.problems});
      return 1;
    }
    throw error;
  }
  if (!config.database) {
    console.info("MIGRATIONS_SKIPPED", {reason: "DATABASE_URL is not set"});
    return 0;
  }
  const {pool, tls} = createPostgresPool(config.database);
  pool.on("error", () => undefined); // an idle client dying must not crash the build
  const timeout = setTimeout(() => {
    console.warn("MIGRATIONS_DEFERRED", {reason: `no answer from the database in ${TIMEOUT_MS / 1000} s; the app will migrate on its first private request`});
    process.exit(0);
  }, TIMEOUT_MS);
  timeout.unref();
  try {
    const result = await runPostgresMigrations(pool, {forbidPublicSchema: config.database.forbidPublicSchema ?? false});
    console.info("MIGRATIONS_DONE", {tls: tls.mode, applied: result.applied, alreadyApplied: result.alreadyApplied});
    return 0;
  } catch (error) {
    if (isDatabaseUnavailableError(error)) {
      console.warn("MIGRATIONS_DEFERRED", {reason: "database unavailable; the app will migrate on its first private request", error: describeDatabaseError(error)});
      return 0;
    }
    console.error("MIGRATIONS_FAILED", {error: describeDatabaseError(error)});
    return 1;
  } finally {
    clearTimeout(timeout);
    await pool.end().catch(() => undefined);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.env, process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error: unknown) => {
    console.error("MIGRATIONS_FAILED", {error: describeDatabaseError(error)});
    process.exitCode = 1;
  });
}
