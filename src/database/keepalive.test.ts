import assert from "node:assert/strict";
import type {AddressInfo} from "node:net";
import {test} from "node:test";
import express from "express";
import {createApp} from "../app.js";
import {createKeepaliveHandler, type KeepaliveOptions} from "./keepalive.routes.js";

async function call(options: KeepaliveOptions, times = 1): Promise<Array<{status: number; body: unknown; retryAfter: string | null}>> {
  const app = express();
  app.get("/api/internal/keepalive", createKeepaliveHandler(options));
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/internal/keepalive`;
  try {
    const results = [];
    for (let i = 0; i < times; i++) {
      const response = await fetch(url);
      results.push({status: response.status, body: await response.json(), retryAfter: response.headers.get("retry-after")});
    }
    return results;
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

test("keepalive runs the ping and answers {ok:true} when the database is up", async () => {
  let pings = 0;
  const [result] = await call({ping: async () => { pings++; }});
  assert.deepEqual(result, {status: 200, body: {ok: true}, retryAfter: null});
  assert.equal(pings, 1);
});

test("keepalive answers 503 without throwing when the database is paused", async () => {
  const [result] = await call({ping: async () => { throw Object.assign(new Error("(ENOTFOUND) tenant/user x not found"), {code: "XX000"}); }});
  assert.equal(result!.status, 503);
  assert.deepEqual(result!.body, {ok: false, error: {code: "DATABASE_UNAVAILABLE", message: "Banco de dados temporariamente indisponível."}});
});

test("keepalive is rate limited: one database ping per window per instance", async () => {
  let pings = 0;
  const results = await call({ping: async () => { pings++; }, minIntervalMs: 60_000}, 3);
  assert.deepEqual(results.map((result) => result.status), [200, 429, 429]);
  assert.equal(pings, 1, "rate-limited calls never reach the database");
  assert.ok(Number(results[1]!.retryAfter) > 0);
});

test("without a database (previews) keepalive answers 503 DATABASE_NOT_CONFIGURED", async () => {
  const app = createApp({privateApi: "unavailable"});
  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/internal/keepalive`);
    assert.equal(response.status, 503);
    assert.equal(((await response.json()) as {error: {code: string}}).error.code, "DATABASE_NOT_CONFIGURED");
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
