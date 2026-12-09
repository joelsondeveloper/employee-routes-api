import {readFileSync} from "node:fs";
import {company} from "../../../src/company/company.config.js";
import {DEMO_EMPLOYEES} from "../../../src/demo/demo-employees.js";
import type {Employee} from "../../../src/employees/employee.types.js";
import {calculateDistance} from "../../../src/geography/geography.utils.js";
import type {RoutingPoint, RoutingProvider} from "../../../src/routing/routing.types.js";
import {type Instance, rng} from "./model.js";

/** The recorded LocationIQ matrix of the 30-person demo (the same one the regression test replays). */
export function demoInstance(): Instance {
  const fixture = JSON.parse(readFileSync(new URL("../../../src/demo/demo-matrix.fixture.json", import.meta.url), "utf8")) as {
    ids: string[]; durations: (number | null)[][]; distances: (number | null)[][];
  };
  const byId = new Map(DEMO_EMPLOYEES.map((employee) => [employee.id, employee]));
  const coords = fixture.ids.map((id) => id === "company" ? company.coordinates : byId.get(id)!);
  const cell = (value: number | null) => {
    if (value === null) throw new Error("the demo fixture has no missing cells");
    return value;
  };
  return {name: "demo-30", ids: fixture.ids, coords: coords.map(({latitude, longitude}) => ({latitude, longitude})),
    dur: fixture.durations.map((row) => row.map(cell)), dist: fixture.distances.map((row) => row.map(cell))};
}

/** Sub-instance with the origin plus the given employee positions (1-based in the parent). */
export function subInstance(parent: Instance, name: string, members: number[]): Instance {
  const keep = [0, ...members];
  return {name, ids: keep.map((i) => parent.ids[i]!), coords: keep.map((i) => parent.coords[i]!),
    dur: keep.map((i) => keep.map((j) => parent.dur[i]![j]!)), dist: keep.map((i) => keep.map((j) => parent.dist[i]![j]!))};
}

/**
 * Synthetic road matrix: haversine × route factor, with speed growing with
 * distance (city streets for short hops, highways for long ones), ±10 %
 * directed noise (one-way streets), then closed under shortest paths so the
 * triangle inequality holds like a real road network.
 */
function syntheticMatrix(coords: {latitude: number; longitude: number}[], seed: number): {dur: number[][]; dist: number[][]} {
  const random = rng(seed);
  const n = coords.length;
  const ROUTE_FACTOR = 1.35;
  const speedKmh = (km: number) => 18 + 22 * Math.min(1, km / 15); // 18 km/h in town, up to 40 km/h
  const dur: number[][] = [];
  const dist: number[][] = [];
  for (let i = 0; i < n; i++) {
    dur.push([]);
    dist.push([]);
    for (let j = 0; j < n; j++) {
      if (i === j) {
        dur[i]!.push(0);
        dist[i]!.push(0);
        continue;
      }
      const km = calculateDistance(coords[i]!, coords[j]!) * ROUTE_FACTOR;
      const noise = 0.9 + 0.2 * random();
      dist[i]!.push(km * 1000 * (0.95 + 0.1 * random()));
      dur[i]!.push((km / speedKmh(km)) * 3600 * noise + 60); // +1 min to start/stop
    }
  }
  for (const matrix of [dur, dist]) {
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const through = matrix[i]![k]! + matrix[k]![j]!;
      if (through < matrix[i]![j]!) matrix[i]![j] = through;
    }
  }
  return {dur, dist};
}

/** Box roughly on land around the company (Recife, Jaboatão, Olinda, Camaragibe, Cabo); the sea is east of ~-34.89. */
const BOX = {minLat: -8.32, maxLat: -7.98, minLon: -35.08, maxLon: -34.89};

function uniformPoint(random: () => number) {
  return {latitude: BOX.minLat + (BOX.maxLat - BOX.minLat) * random(), longitude: BOX.minLon + (BOX.maxLon - BOX.minLon) * random()};
}

function gaussian(random: () => number): number {
  return Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
}

function clusteredPoints(random: () => number, count: number, clusters: number) {
  const centers = Array.from({length: clusters}, () => uniformPoint(random));
  return Array.from({length: count}, () => {
    const center = centers[Math.floor(random() * clusters)]!;
    // σ ≈ 1.2 km (0.011°)
    return {latitude: center.latitude + 0.011 * gaussian(random), longitude: center.longitude + 0.011 * gaussian(random)};
  });
}

export type SyntheticKind = "aglomerado" | "espalhado" | "misto";

export function syntheticInstance(kind: SyntheticKind, count: number, seed: number): Instance {
  const random = rng(seed);
  const points = kind === "aglomerado" ? clusteredPoints(random, count, 12)
    : kind === "espalhado" ? Array.from({length: count}, () => uniformPoint(random))
      : [...clusteredPoints(random, Math.ceil(count / 2), 8), ...Array.from({length: Math.floor(count / 2)}, () => uniformPoint(random))];
  const coords = [company.coordinates, ...points].map(({latitude, longitude}) => ({latitude, longitude}));
  const {dur, dist} = syntheticMatrix(coords, seed * 7919 + 1);
  return {name: `${kind}-${count}`, ids: ["company", ...points.map((_, i) => `s${String(i + 1).padStart(3, "0")}`)], coords, dur, dist};
}

export function employeesOf(instance: Instance): Employee[] {
  return instance.ids.slice(1).map((id, i) => ({id, name: id, address: "", phone: "",
    latitude: instance.coords[i + 1]!.latitude, longitude: instance.coords[i + 1]!.longitude}));
}

export function originOf(instance: Instance): RoutingPoint {
  return {id: instance.ids[0]!, ...instance.coords[0]!};
}

/** RoutingProvider that replays the instance matrix and counts requests (no network). */
export function replayProvider(instance: Instance): RoutingProvider & {requests: number; maxPoints: number} {
  const index = new Map(instance.ids.map((id, i) => [id, i]));
  const provider = {
    requests: 0,
    maxPoints: 0,
    async getMatrix(points: RoutingPoint[]) {
      provider.requests++;
      provider.maxPoints = Math.max(provider.maxPoints, points.length);
      return {points, metrics: points.map((from) => points.map((to) => {
        const i = index.get(from.id);
        const j = index.get(to.id);
        if (i === undefined || j === undefined) throw new Error(`unknown point ${from.id}/${to.id}`);
        return {durationSeconds: instance.dur[i]![j]!, distanceMeters: instance.dist[i]![j]!};
      }))};
    },
  };
  return provider;
}
