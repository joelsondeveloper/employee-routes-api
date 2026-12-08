/**
 * Lazy, self-healing access to the database.
 *
 * The app never waits for PostgreSQL to boot: /health and the guest playground
 * work without it. Private routes call ensureReady(), which connects (and runs
 * the startup checks) on first use. A failure is remembered only for
 * `retryAfterMs`, so a paused or unreachable database neither takes the whole
 * function down nor gets hammered by every request, and the next request after
 * the cool-down tries again. Concurrent callers share a single attempt.
 */
export interface DatabaseGateOptions {
  retryAfterMs?: number;
  now?: () => number;
  onReady?: () => void;
  onUnavailable?: (error: unknown) => void;
}

export class DatabaseGate {
  private ready = false;
  private pending: Promise<boolean> | undefined;
  private failedAt: number | undefined;
  private readonly retryAfterMs: number;
  private readonly now: () => number;

  constructor(private readonly initialize: () => Promise<void>, private readonly options: DatabaseGateOptions = {}) {
    this.retryAfterMs = options.retryAfterMs ?? 15_000;
    this.now = options.now ?? Date.now;
  }

  /** Never throws: false means "unavailable right now". */
  ensureReady(): Promise<boolean> {
    if (this.ready) return Promise.resolve(true);
    if (this.pending) return this.pending;
    if (this.failedAt !== undefined && this.now() - this.failedAt < this.retryAfterMs) return Promise.resolve(false);
    this.pending = this.initialize().then(
      () => {
        this.ready = true;
        this.failedAt = undefined;
        this.options.onReady?.();
        return true;
      },
      (error: unknown) => {
        this.failedAt = this.now();
        this.options.onUnavailable?.(error);
        return false;
      },
    ).finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }

  /** A query failed with a connection-class error: re-check before trusting the database again. */
  markUnavailable(error: unknown): void {
    if (!this.ready) return;
    this.ready = false;
    this.failedAt = this.now();
    this.options.onUnavailable?.(error);
  }
}

const UNAVAILABLE_CODES = new Set([
  "ECONNREFUSED", "ENOTFOUND", "ETIMEDOUT", "ECONNRESET", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "EPIPE",
  // PostgreSQL: connection exceptions (08xxx), admin/crash shutdown, cannot connect now, too many connections.
  "08000", "08001", "08003", "08004", "08006", "57P01", "57P02", "57P03", "53300",
]);
const UNAVAILABLE_MESSAGES = [
  /tenant\/user .* not found/i, // Supabase pooler while the project is paused
  /connection terminated/i,
  /timeout exceeded when trying to connect/i,
  /connection timeout/i,
  /server closed the connection unexpectedly/i,
];

/** True for "the database cannot be reached", as opposed to a bug or a bad query. */
export function isDatabaseUnavailableError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const {code, message} = error as {code?: unknown; message?: unknown};
  if (typeof code === "string" && UNAVAILABLE_CODES.has(code)) return true;
  return typeof message === "string" && UNAVAILABLE_MESSAGES.some((pattern) => pattern.test(message));
}

/** Log-safe description: error class, code and message (pg messages carry no passwords). */
export function describeDatabaseError(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const code = (error as {code?: unknown}).code;
  return `${error.name}${typeof code === "string" ? ` ${code}` : ""}: ${error.message}`.slice(0, 300);
}

export const DATABASE_UNAVAILABLE_BODY = {
  error: {
    code: "PRIVATE_API_UNAVAILABLE",
    message: "Banco de dados temporariamente indisponível. Tente novamente em instantes; o modo visitante continua funcionando.",
  },
} as const;
