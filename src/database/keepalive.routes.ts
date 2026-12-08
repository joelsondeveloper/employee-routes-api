import type {RequestHandler} from "express";
import {describeDatabaseError} from "./database-gate.js";

/**
 * GET /api/internal/keepalive, called once a day by a Vercel cron so the
 * Supabase free project does not pause for inactivity (it pauses after ~7 days).
 *
 * Public on purpose (no new secret): it runs only `select 1`, reads and writes
 * no data and returns nothing but {ok}. A per-instance rate limit keeps it from
 * becoming a way to open database connections on demand.
 */
export interface KeepaliveOptions {
  /** Runs `select 1`; undefined when the deployment has no database (previews). */
  ping?: () => Promise<void>;
  minIntervalMs?: number;
  now?: () => number;
}

export function createKeepaliveHandler(options: KeepaliveOptions): RequestHandler {
  const minIntervalMs = options.minIntervalMs ?? 30_000;
  const now = options.now ?? Date.now;
  let lastPingAt: number | undefined;

  return async (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    if (!options.ping) {
      return response.status(503).json({ok: false, error: {code: "DATABASE_NOT_CONFIGURED", message: "Este ambiente não tem banco de dados."}});
    }
    const current = now();
    if (lastPingAt !== undefined && current - lastPingAt < minIntervalMs) {
      response.setHeader("Retry-After", Math.ceil((lastPingAt + minIntervalMs - current) / 1000));
      return response.status(429).json({ok: false, error: {code: "KEEPALIVE_RATE_LIMITED", message: "Aguarde antes de chamar novamente."}});
    }
    lastPingAt = current;
    try {
      await options.ping();
      console.info("DATABASE_KEEPALIVE", {ok: true});
      return response.json({ok: true});
    } catch (error) {
      console.warn("DATABASE_KEEPALIVE", {ok: false, error: describeDatabaseError(error)});
      return response.status(503).json({ok: false, error: {code: "DATABASE_UNAVAILABLE", message: "Banco de dados temporariamente indisponível."}});
    }
  };
}
