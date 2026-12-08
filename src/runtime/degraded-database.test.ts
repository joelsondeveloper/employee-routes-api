import assert from "node:assert/strict";
import type {AddressInfo} from "node:net";
import {test} from "node:test";
import type {Express} from "express";
import {createApp, type DatabaseAvailability} from "../app.js";
import {loadConfig} from "../config/config.js";
import {DatabaseGate, isDatabaseUnavailableError} from "../database/database-gate.js";
import {InMemoryEmployeeRepository} from "../database/in-memory-employee-repository.js";
import {calculateDistance} from "../geography/geography.utils.js";
import type {RoutingPoint} from "../routing/routing.types.js";
import {buildApp} from "./build-app.js";

async function withServer(app: Express, callback: (url: string) => Promise<void>): Promise<void> {
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try { await callback(`http://127.0.0.1:${(server.address() as AddressInfo).port}`); }
  finally { await new Promise<void>((resolve) => server.close(() => resolve())); }
}

const json = {"Content-Type": "application/json"};
const roadLikeProvider = {async getMatrix(points: RoutingPoint[]) {
  return {points, metrics: points.map((a) => points.map((b) => ({distanceMeters: calculateDistance(a, b) * 1300, durationSeconds: calculateDistance(a, b) * 1300 / 8})))};
}};

test("buildApp boots without waiting for an unreachable database; guest works, private routes answer 503", async () => {
  // Port 1 on localhost refuses connections: a real connection failure, no mock.
  const {config} = loadConfig({NODE_ENV: "development", DATABASE_URL: "postgresql://u:p@127.0.0.1:1/db", LOCATIONIQ_API_KEY: "k", GOOGLE_CLIENT_ID: "c.apps.googleusercontent.com", SESSION_SECRET: "x".repeat(40)});
  const started = Date.now();
  const app = await buildApp(config);
  assert.ok(Date.now() - started < 1_000, "boot does not wait for the database");
  await withServer(app, async (url) => {
    assert.equal((await fetch(`${url}/health`)).status, 200);
    const guest = await fetch(`${url}/api/guest/employees`);
    assert.equal(guest.status, 200);
    assert.equal(((await guest.json()) as unknown[]).length, 30);
    for (const [method, path] of [["GET", "/employees"], ["GET", "/api/auth/me"], ["POST", "/api/auth/google"], ["POST", "/api/routes/optimize"]] as const) {
      const response = await fetch(`${url}${path}`, {method, headers: json, ...(method === "POST" ? {body: "{}"} : {})});
      assert.equal(response.status, 503, `${method} ${path}`);
      const body = await response.json() as {error: {code: string; message: string}};
      assert.equal(body.error.code, "PRIVATE_API_UNAVAILABLE");
      assert.match(body.error.message, /Banco de dados temporariamente indisponível/);
    }
    // /health and guest still answer after the failed attempts: nothing was cached as fatal.
    assert.equal((await fetch(`${url}/health`)).status, 200);
    const keepalive = await fetch(`${url}/api/internal/keepalive`);
    assert.equal(keepalive.status, 503);
    assert.deepEqual(await keepalive.json(), {ok: false, error: {code: "DATABASE_UNAVAILABLE", message: "Banco de dados temporariamente indisponível."}});
  });
});

test("guest optimization runs end to end while the database is down", async () => {
  const unavailable: DatabaseAvailability = {ensureReady: async () => false, markUnavailable: () => undefined};
  const app = createApp({
    requireAuthentication: true,
    database: unavailable,
    employees: {employeeRepository: new InMemoryEmployeeRepository()},
    guest: {routingProviderFactory: () => roadLikeProvider},
  });
  await withServer(app, async (url) => {
    const employees = await (await fetch(`${url}/api/guest/employees`)).json();
    const optimized = await fetch(`${url}/api/guest/routes/optimize`, {method: "POST", headers: json, body: JSON.stringify({employees})});
    assert.equal(optimized.status, 200);
    const result = await optimized.json() as {groups: unknown[]; summary: {totalEmployees: number}};
    assert.equal(result.summary.totalEmployees, 30);
    assert.ok(result.groups.length > 0);
    assert.equal((await fetch(`${url}/employees`)).status, 503);
  });
});

test("a database failure in the middle of a request answers 503 and makes the gate re-check", async () => {
  let checks = 0;
  const gate = new DatabaseGate(async () => { checks++; }, {retryAfterMs: 0});
  const broken = new InMemoryEmployeeRepository();
  broken.list = async () => { throw Object.assign(new Error("Connection terminated unexpectedly"), {code: undefined}); };
  const app = createApp({requireAuthentication: false, database: gate, employees: {employeeRepository: broken}});
  await withServer(app, async (url) => {
    const response = await fetch(`${url}/employees`);
    assert.equal(response.status, 503);
    assert.equal((await response.json() as {error: {code: string}}).error.code, "PRIVATE_API_UNAVAILABLE");
    await fetch(`${url}/employees`);
    assert.equal(checks, 2, "the next request re-checked the database instead of trusting a stale 'ready'");
  });
});

test("the gate retries after its cool-down and shares one attempt between concurrent callers", async () => {
  let clock = 0;
  let attempts = 0;
  let healthy = false;
  const gate = new DatabaseGate(async () => { attempts++; await Promise.resolve(); if (!healthy) throw Object.assign(new Error("connect"), {code: "ECONNREFUSED"}); }, {retryAfterMs: 15_000, now: () => clock});
  assert.deepEqual(await Promise.all([gate.ensureReady(), gate.ensureReady(), gate.ensureReady()]), [false, false, false]);
  assert.equal(attempts, 1, "concurrent callers share one attempt");
  clock = 10_000;
  assert.equal(await gate.ensureReady(), false);
  assert.equal(attempts, 1, "no new attempt inside the cool-down");
  healthy = true;
  clock = 16_000;
  assert.equal(await gate.ensureReady(), true, "recovers after the cool-down");
  assert.equal(attempts, 2);
  assert.equal(await gate.ensureReady(), true);
  assert.equal(attempts, 2, "ready is cached");
});

test("connection-class errors are recognised, ordinary errors are not", () => {
  for (const error of [
    Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:6543"), {code: "ECONNREFUSED"}),
    Object.assign(new Error("(ENOTFOUND) tenant/user employee_routes.ref not found"), {code: "XX000"}),
    new Error("Connection terminated unexpectedly"),
    new Error("timeout exceeded when trying to connect"),
    Object.assign(new Error("the database system is starting up"), {code: "57P03"}),
  ]) assert.equal(isDatabaseUnavailableError(error), true, error.message);
  for (const error of [new Error("boom"), Object.assign(new Error("duplicate key"), {code: "23505"}), undefined, "x"]) {
    assert.equal(isDatabaseUnavailableError(error), false);
  }
});
