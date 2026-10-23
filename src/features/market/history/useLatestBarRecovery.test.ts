import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { renderHook } from '@testing-library/react';
import { useLatestBarRecovery } from './useLatestBarRecovery';

let requests = 0;
const { rerender, unmount } = renderHook(
  ({ key, load }: { key: string | null; load: () => void }) => useLatestBarRecovery(key, load),
  { initialProps: { key: 'MNQ|86400|fill-1' as string | null, load: () => { requests += 1; } } }
);
assert.equal(requests, 1, 'an uncovered fill should request one catch-up');
for (let index = 0; index < 20; index += 1) {
  // Dashboard loading/succeeded changes recreate its callback. Quiet or stale
  // responses must not turn these renders into another round of HTTP requests.
  rerender({ key: 'MNQ|86400|fill-1', load: () => { requests += 1; } });
}
assert.equal(requests, 1, 'the same uncovered fill must not poll after re-renders');
rerender({ key: 'MNQ|86400|fill-2', load: () => { requests += 1; } });
assert.equal(requests, 2, 'a new fill may request a new catch-up');
rerender({ key: null, load: () => { requests += 1; } });
assert.equal(requests, 2, 'covered fills do not request catch-up');
unmount();

const chartSource = readFileSync('src/features/dashboard/components/PineEnabledMarketChart.tsx', 'utf8');
assert.doesNotMatch(chartSource, /onLoadLater/, 'auto-follow/range changes must not fetch REST snapshots');
console.log('Chart updates and callback changes do not poll; new fills still recover once');
