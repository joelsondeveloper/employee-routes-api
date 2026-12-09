/**
 * Prints the markdown tables of docs/audit/ALGORITHM_REVIEW.md from
 * out/results-ts.json and out/results-cpsat.json.
 *
 *   npx tsx scripts/analysis/report.ts
 */
import {existsSync, readFileSync} from "node:fs";
import {type FareModel, type Instance, metricsOf, type SolutionMetrics} from "./lib/model.js";

const OUT = new URL("./out/", import.meta.url);
const ts = JSON.parse(readFileSync(new URL("results-ts.json", OUT), "utf8")) as {
  fareModel: FareModel;
  rows: {instance: string; n: number; method: string; metrics: SolutionMetrics; cpuMs?: number}[];
  scale: {instance: string; n: number; externalCalls: number; largestRequest: number; cpuMsCold: number; cpuMsWarm: number; heapDeltaMb: number}[];
  problems: Record<string, {aloneCouldJoin: unknown[]; mergeableCars: unknown[]; worseStopOrder: {productionFare: number; bestFare: number}[];
    rejectedRepairable: {repairedCars: number; repairedFare: number; productionFare: number}[]}>;
  sensitivity: Record<string, {deterministic: boolean; shuffles: number; differentPartitions: number; fareMin: number; fareMax: number}>;
};
const cpsatPath = new URL("results-cpsat.json", OUT);
const cpsat = existsSync(cpsatPath) ? JSON.parse(readFileSync(cpsatPath, "utf8")) as
  {instance: string; status: string; objective: number; bound: number; seconds: number; columns: number; orders: number[][]}[] : [];

for (const result of cpsat) {
  const instance = JSON.parse(readFileSync(new URL(`instance-${result.instance}.json`, OUT), "utf8")) as Instance;
  ts.rows.push({instance: result.instance, n: instance.ids.length - 1,
    method: result.status === "OPTIMAL" ? "ótimo exato (CP-SAT)" : `CP-SAT ${Math.round(result.seconds)} s (gap ${((result.objective - result.bound) / result.objective * 100).toFixed(1)} %)`,
    metrics: metricsOf(instance, result.orders, ts.fareModel), cpuMs: result.seconds * 1000});
}

const brl = (value: number) => `R$ ${value.toFixed(2).replace(".", ",")}`;
const num = (value: number, digits = 1) => value.toFixed(digits).replace(".", ",");

const instances = [...new Set(ts.rows.map((row) => row.instance))];
for (const name of instances) {
  const rows = ts.rows.filter((row) => row.instance === name);
  const reference = rows.find((row) => row.method.startsWith("ótimo") || row.method.startsWith("CP-SAT"));
  console.log(`\n#### ${name} (${rows[0]!.n} funcionários)\n`);
  console.log("| Método | Custo | vs. referência | Carros | Inválidos | km | Desvio máx. | Desvio médio | Sozinhos | Tempo CPU |");
  console.log("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
  for (const row of rows) {
    const m = row.metrics;
    const delta = reference ? `${m.fare >= reference.metrics.fare ? "+" : ""}${num((m.fare / reference.metrics.fare - 1) * 100)} %` : "";
    console.log(`| ${row.method} | ${brl(m.fare)} | ${delta} | ${m.cars} | ${m.invalidCars} | ${num(m.km)} | ${num(m.maxDetourMin)} min | ${num(m.meanDetourMin)} min | ${m.alone} | ${row.cpuMs === undefined ? "" : `${Math.round(row.cpuMs)} ms`} |`);
  }
}

console.log("\n#### Resumo dos 8 cenários de 12 (média do excesso de custo sobre o ótimo)\n");
const small = instances.filter((name) => ts.rows.find((row) => row.instance === name)!.n === 12);
const methods = [...new Set(ts.rows.filter((row) => small.includes(row.instance)).map((row) => row.method))];
console.log("| Método | Excesso médio | Pior caso | Carros a mais (soma) | Carros inválidos (soma) |");
console.log("|---|---:|---:|---:|---:|");
for (const method of methods) {
  const gaps: number[] = [];
  let extraCars = 0;
  let invalid = 0;
  for (const name of small) {
    const row = ts.rows.find((r) => r.instance === name && r.method === method)!;
    const best = ts.rows.find((r) => r.instance === name && r.method === "ótimo exato (DP)")!;
    gaps.push(row.metrics.fare / best.metrics.fare - 1);
    extraCars += row.metrics.cars - best.metrics.cars;
    invalid += row.metrics.invalidCars;
  }
  console.log(`| ${method} | +${num(gaps.reduce((a, b) => a + b, 0) / gaps.length * 100)} % | +${num(Math.max(...gaps) * 100)} % | ${extraCars} | ${invalid} |`);
}

console.log("\n#### Escala (algoritmo atual, perfil Normal, matriz gravada/sintética, sem rede)\n");
console.log("| Cenário | n | Chamadas Matrix | Maior requisição | CPU 1ª execução | CPU 2ª execução | Heap (delta) |");
console.log("|---|---:|---:|---:|---:|---:|---:|");
for (const row of ts.scale) {
  console.log(`| ${row.instance} | ${row.n} | ${row.externalCalls} | ${row.largestRequest} pontos | ${Math.round(row.cpuMsCold)} ms | ${Math.round(row.cpuMsWarm)} ms | ${num(row.heapDeltaMb)} MB |`);
}

console.log("\n#### Problemas encontrados na solução atual\n");
console.log("| Cenário | Sozinho que caberia em outro carro | Pares de carros que podiam virar um | Carros com ordem de paradas mais cara | Carros rejeitados (conserto dividindo o próprio carro) | Determinístico | Partição muda ao embaralhar a entrada |");
console.log("|---|---:|---:|---:|---:|---|---:|");
for (const name of instances) {
  const p = ts.problems[name];
  const s = ts.sensitivity[name];
  if (!p || !s) continue;
  const orderLoss = p.worseStopOrder.reduce((sum, item) => sum + item.productionFare - item.bestFare, 0);
  const repairDelta = p.rejectedRepairable.reduce((sum, item) => sum + item.repairedFare - item.productionFare, 0);
  const rejected = p.rejectedRepairable.length ? `+${p.rejectedRepairable.reduce((sum, item) => sum + item.repairedCars - 1, 0)} carros, ${brl(repairDelta)}` : "";
  console.log(`| ${name} | ${p.aloneCouldJoin.length} | ${p.mergeableCars.length} | ${p.worseStopOrder.length} (${brl(orderLoss)}) | ${p.rejectedRepairable.length}${rejected ? ` (${rejected})` : ""} | ${s.deterministic ? "sim" : "não"} | ${s.differentPartitions}/${s.shuffles} (${brl(s.fareMin)}–${brl(s.fareMax)}) |`);
}
