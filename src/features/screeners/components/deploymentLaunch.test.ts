import assert from 'node:assert/strict';
import { deploymentLaunch } from './deploymentLaunch';

async function check() {
  let creates = 0;
  const started: number[] = [];
  const created: number[] = [];
  const launch = deploymentLaunch(async () => ({ deploymentId: ++creates + 40 }), async id => {
    started.push(id);
    if (started.length === 1) throw new Error('start failed');
  }, id => created.push(id));
  await assert.rejects(launch.run(), /start failed/);
  assert.deepEqual(created, [41]);
  assert.equal(await launch.run(), 41);
  assert.equal(creates, 1);
  assert.deepEqual(started, [41, 41]);

  let release!: () => void;
  let concurrentCreates = 0;
  let concurrentStarts = 0;
  const waiting = new Promise<void>(resolve => { release = resolve; });
  const concurrent = deploymentLaunch(async () => {
    concurrentCreates += 1;
    await waiting;
    return { deploymentId: 99 };
  }, async () => { concurrentStarts += 1; }, () => {});
  const first = concurrent.run();
  const second = concurrent.run();
  assert.equal(first, second, 'rapid repeated clicks share one operation');
  release();
  await Promise.all([first, second]);
  assert.equal(concurrentCreates, 1);
  assert.equal(concurrentStarts, 1);
}
void check().catch(error => { console.error(error); process.exitCode = 1; });
