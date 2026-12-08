// THROWAWAY SPIKE for the 30-employee demo (never merged). Preview only; requires
// the token below (a nonce, not a credential). Geocodes public places, runs the
// real optimizer and shows how the client IP reaches the function.
import type {IncomingMessage, ServerResponse} from "node:http";
import {company} from "../src/company/company.config.js";
import {optimizeEmployeeRoutes} from "../src/optimization/employee-route-optimization.service.js";
import {LocationIQRoutingProvider} from "../src/routing/providers/locationiq-routing.provider.js";
import {ExecutionRoutingProvider} from "../src/routing/execution-routing.provider.js";
import type {RoutingMatrix, RoutingPoint} from "../src/routing/routing.types.js";

const TOKEN = "2aa5f0cc3609cc80a97025f9";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  response.setHeader("Content-Type", "application/json");
  response.setHeader("Cache-Control", "no-store");
  const url = new URL(request.url ?? "/", "http://local");
  const key = process.env.LOCATIONIQ_API_KEY;
  if (process.env.VERCEL_ENV !== "preview" || !key || url.searchParams.get("token") !== TOKEN) { response.statusCode = 404; response.end("{}"); return; }
  const mode = url.searchParams.get("mode");
  try {
    if (mode === "ip") {
      const h = request.headers;
      response.end(JSON.stringify({socket: request.socket.remoteAddress, xff: h["x-forwarded-for"] ?? null, xRealIp: h["x-real-ip"] ?? null, xVercelForwardedFor: h["x-vercel-forwarded-for"] ?? null}));
      return;
    }
    if (mode === "geocode") {
      const queries = JSON.parse(url.searchParams.get("q") ?? "[]") as string[];
      const out = [];
      for (const q of queries.slice(0, 40)) {
        const params = new URLSearchParams({key, q, format: "json", limit: "1", countrycodes: "br", "accept-language": "pt-BR"});
        const res = await fetch(`https://us1.locationiq.com/v1/search.php?${params}`, {signal: AbortSignal.timeout(10_000)});
        const body = await res.json().catch(() => null) as Array<{lat: string; lon: string; display_name: string; class: string; type: string}> | null;
        const hit = Array.isArray(body) ? body[0] : undefined;
        out.push(hit ? {q, lat: Number(hit.lat), lon: Number(hit.lon), name: hit.display_name, kind: `${hit.class}/${hit.type}`} : {q, status: res.status});
        await sleep(1100);
      }
      response.end(JSON.stringify(out));
      return;
    }
    if (mode === "matrix") {
      // Full N x N matrix (origin first), collected from the real block-pair requests.
      const rows = JSON.parse(url.searchParams.get("e") ?? "[]") as Array<[string, number, number]>;
      const points: RoutingPoint[] = [{id: "company", ...company.coordinates}, ...rows.map(([id, latitude, longitude]) => ({id, latitude, longitude}))];
      const seen: RoutingMatrix[] = [];
      const real = new LocationIQRoutingProvider();
      const recording = {async getMatrix(p: RoutingPoint[]) { const m = await real.getMatrix(p); seen.push(m); return m; }};
      await new ExecutionRoutingProvider(recording).prepare(points);
      const cell = (a: string, b: string) => {
        for (const m of seen) { const i = m.points.findIndex((x) => x.id === a), j = m.points.findIndex((x) => x.id === b); if (i >= 0 && j >= 0) return m.metrics[i]![j]; }
        return undefined;
      };
      response.end(JSON.stringify({ids: points.map((x) => x.id), calls: seen.length,
        durations: points.map((a) => points.map((b) => { const c = cell(a.id, b.id); return c === null ? null : c === undefined ? "missing" : Math.round(c.durationSeconds * 10) / 10; })),
        distances: points.map((a) => points.map((b) => { const c = cell(a.id, b.id); return c === null ? null : c === undefined ? "missing" : Math.round(c.distanceMeters); }))}));
      return;
    }
    if (mode === "optimize") {
      const rows = JSON.parse(url.searchParams.get("e") ?? "[]") as Array<[string, number, number]>;
      const employees = rows.map(([id, latitude, longitude]) => ({id, name: id, address: "", phone: "", latitude, longitude}));
      const origin = {id: "company", ...company.coordinates};
      const result = await optimizeEmployeeRoutes(origin, employees, new LocationIQRoutingProvider(), undefined, undefined, {budgetMs: 240_000});
      response.end(JSON.stringify({
        diagnostics: result.diagnostics, summary: result.summary,
        groups: result.groups.map((g) => ({n: g.groupNumber, ok: g.acceptable, ids: g.stopOrder.slice(1), minutes: Math.round(g.totalDurationSeconds / 60), km: Math.round(g.totalDistanceMeters / 100) / 10, maxExtraMin: Math.round(g.maxExtraDurationSeconds / 60), direct: g.passengerMetrics.map((m) => [m.pointId, Math.round(m.directDurationSeconds / 60), Math.round(m.extraDurationSeconds / 60)])})),
        issues: result.issues.map((i) => ({type: i.type, reason: i.reason})),
      }));
      return;
    }
    response.statusCode = 400; response.end(JSON.stringify({error: "mode?"}));
  } catch (error) {
    response.statusCode = 500;
    response.end(JSON.stringify({error: error instanceof Error ? error.name + ": " + error.message.replace(/key=[^&\s]+/g, "key=[redacted]") : "unknown"}));
  }
}
