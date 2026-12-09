/**
 * Demo of 30 (recorded matrix) and synthetic 100 under the three profiles
 * (analysis only, no network):  npx tsx scripts/analysis/profiles-demo.ts
 */
import {optimizeEmployeeRoutes} from "../../src/optimization/employee-route-optimization.service.js";
import {resolveOptimizationConfig} from "../../src/optimization/optimization-behavior.config.js";
import {demoInstance, employeesOf, originOf, replayProvider, syntheticInstance} from "./lib/instances.js";
import type {Instance} from "./lib/model.js";

const runs: [string, string, unknown][] = [["Normal", "NORMAL", undefined], ["Conservador", "CONSERVATIVE", undefined],
  ["Econômico (conforto 0)", "ECONOMIC", {comfortPerDetourMinute: 0}], ["Econômico (conforto 0,20)", "ECONOMIC", undefined]];

async function table(instance: Instance) {
  console.log(`\n${instance.name}\n| Perfil | Custo estimado | Carros | Inválidos | Desvio máx. | Desvio médio | Chamadas Matrix | Busca local | Tempo total (CPU) |`);
  console.log("|---|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const [label, profile, custom] of runs) {
    const resolved = resolveOptimizationConfig(profile, custom);
    const provider = replayProvider(instance);
    const started = performance.now();
    const result = await optimizeEmployeeRoutes(originOf(instance), employeesOf(instance), provider, resolved.config, resolved.profile);
    const ms = performance.now() - started;
    const metrics = result.groups.flatMap((group) => group.passengerMetrics.map((metric) => metric.extraDurationSeconds));
    const cost = result.groups.reduce((sum, group) => sum + group.estimatedFareBrl, 0);
    const ls = result.diagnostics?.localSearch;
    console.log(`| ${label} | R$ ${cost.toFixed(2).replace(".", ",")} | ${result.groups.length} | ${result.summary.rejectedGroups} | ${(Math.max(...metrics) / 60).toFixed(1).replace(".", ",")} min | ${(metrics.reduce((a, b) => a + b, 0) / metrics.length / 60).toFixed(1).replace(".", ",")} min | ${provider.requests} | ${ls?.iterations} it., ${ls?.durationMs} ms${ls?.timeCapped ? " (teto)" : ""} | ${Math.round(ms)} ms |`);
  }
}

await table(demoInstance());
if (process.argv.includes("--100")) {
  for (const [kind, seed] of [["aglomerado", 101], ["espalhado", 202], ["misto", 303]] as const) await table(syntheticInstance(kind, 100, seed));
}
