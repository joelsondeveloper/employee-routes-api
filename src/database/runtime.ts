import type {Pool} from "pg";
import type {DatabaseConfig} from "../config/config.js";
import {DatabaseGate, describeDatabaseError} from "./database-gate.js";
import {createPostgresPool, type PostgresTlsSummary} from "./postgres-connection.js";
import {runPostgresMigrations} from "./postgres-migrations.js";
import {PostgresAuthRepository, PostgresEmployeeRepository} from "./postgres-repositories.js";

export interface PostgresRuntime {
  pool: Pool;
  tls: PostgresTlsSummary;
  gate: DatabaseGate;
  employeeRepository: PostgresEmployeeRepository;
  authRepository: PostgresAuthRepository;
  /** `select 1` behind the gate, for the keepalive endpoint. */
  ping: () => Promise<void>;
}

/**
 * Builds everything synchronously: pg pools connect lazily, so nothing here
 * touches the network. The first private request opens the connection through
 * the gate (startup migrations included).
 */
export function createPostgresRuntime(database: DatabaseConfig): PostgresRuntime {
  const {pool, tls} = createPostgresPool(database);
  const gate = new DatabaseGate(async () => { await runPostgresMigrations(pool, {forbidPublicSchema: database.forbidPublicSchema ?? false}); }, {
    onReady: () => console.info("DATABASE_READY", {tls: tls.mode, ...(tls.servername ? {servername: tls.servername} : {}), poolMax: database.poolMax}),
    onUnavailable: (error) => console.warn("DATABASE_UNAVAILABLE", {error: describeDatabaseError(error)}),
  });
  // An idle client that dies (e.g. the project is paused) emits on the pool; without
  // a listener Node treats it as an uncaught error and the function crashes.
  pool.on("error", (error) => gate.markUnavailable(error));
  return {
    pool,
    tls,
    gate,
    employeeRepository: new PostgresEmployeeRepository(pool),
    authRepository: new PostgresAuthRepository(pool),
    ping: async () => {
      if (!(await gate.ensureReady())) throw new Error("Database unavailable.");
      await pool.query("select 1");
    },
  };
}
