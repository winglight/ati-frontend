import { registerSessionCache } from './sessionCache';
import { fetchSpecDeploymentDailyMetrics, type SpecDeploymentDailyMetrics } from './specApi';

interface Snapshot<T> { value?: T; pending?: Promise<T>; revision: number }
const snapshots = new Map<string, Map<string, Snapshot<unknown>>>();
const catalog = (scope: string) => {
  let values = snapshots.get(scope);
  if (!values) { values = new Map(); snapshots.set(scope, values); }
  return values;
};

// Bootstrap data is shared by layout instances. Commands and actual socket
// reconnections can replace the snapshot; ordinary remounts reuse it.
export function readTradingSnapshot<T>(scope: string, name: string, load: () => Promise<T>, refresh = false): Promise<T> {
  const values = catalog(scope);
  let entry = values.get(name) as Snapshot<T> | undefined;
  if (!entry) { entry = { revision: 0 }; values.set(name, entry); }
  if (!refresh && entry.pending) return entry.pending;
  if (!refresh && entry.value !== undefined) return Promise.resolve(entry.value);
  const target = entry;
  if (refresh) target.revision += 1;
  const revision = target.revision;
  const pending = load().then(result => {
    if (target.revision === revision) target.value = result;
    return result;
  }).finally(() => { if (target.pending === pending) target.pending = undefined; });
  target.pending = pending;
  return pending;
}

export function updateTradingSnapshot<T>(scope: string, name: string, update: (previous: T | undefined) => T | undefined) {
  const values = catalog(scope);
  const entry = (values.get(name) ?? { revision: 0 }) as Snapshot<T>;
  const value = update(entry.value);
  if (value === undefined) return;
  entry.value = value;
  entry.revision += 1;
  values.set(name, entry);
}

type Metric = SpecDeploymentDailyMetrics;
interface DailyMetrics {
  date: string;
  entries: Map<number, Promise<Metric | null>>;
}
const metrics = new Map<string, DailyMetrics>();
export function clearTradingMetrics(scope: string) { metrics.delete(scope); }

export async function readTradingMetrics(scope: string, date: string, token: string, ids: number[]): Promise<Metric[]> {
  let cached = metrics.get(scope);
  if (!cached || cached.date !== date) {
    cached = { date, entries: new Map() };
    metrics.set(scope, cached);
  }
  const entries = cached.entries;
  const missing = ids.filter(id => !entries.has(id));
  // Keep the request within the native endpoint's bounded input contract.
  for (let start = 0; start < missing.length; start += 100) {
    const batch = missing.slice(start, start + 100);
    const response = fetchSpecDeploymentDailyMetrics(token, batch).then(rows => new Map(rows.map(row => [row.deploymentId, row])));
    for (const id of batch) {
      const pending = response.then(rows => rows.get(id) ?? null).catch(error => {
        if (entries.get(id) === pending) entries.delete(id);
        throw error;
      });
      entries.set(id, pending);
    }
  }
  return (await Promise.all(ids.map(id => entries.get(id)))).filter((item): item is Metric => item != null);
}

export function updateTradingMetric(scope: string, date: string, metric: Metric) {
  let cached = metrics.get(scope);
  if (!cached || cached.date !== date) {
    cached = { date, entries: new Map() };
    metrics.set(scope, cached);
  }
  cached.entries.set(metric.deploymentId, Promise.resolve(metric));
}

registerSessionCache(() => { snapshots.clear(); metrics.clear(); });
