const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const esbuild = require('esbuild');

const root = path.resolve(__dirname, '..');
const read = (filename) => readFileSync(path.join(root, filename), 'utf8');

async function main() {
  const panel = read('src/features/dashboard/components/SpecStrategiesPanel.tsx');
  assert.doesNotMatch(panel, /strategyNavigation/);
  for (const name of ['SpecStrategyDetailModal', 'MlSpecStrategyDetailModal']) {
    const modal = read('src/components/modals/'+ name + '.tsx');
    assert.doesNotMatch(modal, /strategyNavigation/);
    assert.match(modal, /<Modal[\s\S]*?inlineHeader[\s\S]*?headerActions=/);
  }
  const bundle = await esbuild.build({
    bundle: true, write: false, jsx: 'automatic', outfile: 'layout.js',
    stdin: { resolveDir: root, loader: 'tsx', contents: `
      import {createRoot} from 'react-dom/client';
      import Modal from './src/components/modals/Modal';
      import StrategyIdentity from './src/components/strategy/StrategyIdentity';
      const mode = location.hash.slice(1);
      const name = mode === 'long' ? '示例超长策略名称 '.repeat(12) : 'TrendTracker 2.1 Pro';
      const deployment = {deploymentId: 6, versionLabel: 'v9', subscriptionBindings:
        ['5m', '1h', '1d'].map(timeframe => ({symbol: 'MNQ', timeframe}))};
      const status = mode === 'ml' ? 'Paper' : mode === 'stopped' ? 'Stopped' : 'Running';
      const action = mode === 'stopped' ? 'Start' : 'Stop';
      createRoot(document.getElementById('root')).render(
        <Modal open inlineHeader={mode !== 'default'} onClose={() => document.body.dataset.closed = 'yes'}
          title={name} subtitle={mode === 'ml' ? 'Deployment #6 · v9 · running' : <StrategyIdentity deployment={deployment} symbol="MNQ"/>}
          headerActions={<><span data-status>{status}</span>{mode !== 'ml' && <button onClick={() => document.body.dataset.action=action}>{action}</button>}</>}>
          <div>Details</div>
        </Modal>
      );
    ` },
    plugins: [{
      name: 'layout-fixture',
      setup(build) {
        build.onResolve({filter: /^@utils\/modalDismiss$/}, () => ({path: path.join(root, 'src/utils/modalDismiss.ts')}));
        build.onResolve({filter: /^@i18n$/}, () => ({path: 'i18n', namespace: 'fixture'}));
        build.onLoad({filter: /.*/, namespace: 'fixture'}, () => ({contents: "export const useTranslation = () => ({t: () => 'Close'});"}));
      }
    }]
  });
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || undefined});
  try {
    for (const [width, mode] of [[1280,'running'], [1280,'ml'], [768,'stopped'], [375,'long'], [320,'ml'], [1280,'default']]) {
      const page = await browser.newPage({viewport:{width,height:720}});
      await page.goto('about:blank#'+mode);
      await page.setContent('<div id="root"></div>');
      await page.addStyleTag({content:'*{box-sizing:border-box}body{margin:0;font:16px sans-serif}h2{margin:0}' + bundle.outputFiles.find(f => f.path.endsWith('.css')).text});
      await page.addScriptTag({content:bundle.outputFiles.find(f => f.path.endsWith('.js')).text});
      await page.getByRole('heading').waitFor();
      const header = await page.locator('[data-status]').evaluate((status) => {
        const dialog = status.closest('[role="dialog"]');
        const title = dialog.querySelector('h2');
        const boxes = [title, dialog.querySelector('p'), status, ...dialog.querySelectorAll('button')].map(e => {
          const r = e.getBoundingClientRect();
          return {x:r.left,right:r.right,width:r.width,middle:r.top+r.height/2};
        });
        return {boxes, height: dialog.firstElementChild.getBoundingClientRect().height, dialogWidth: dialog.getBoundingClientRect().width};
      });
      if (mode === 'default') {
        assert(header.boxes[1].middle > header.boxes[0].middle + 5, 'Other dialogs keep stacked titles');
      } else {
        assert(header.height <= 52, JSON.stringify({width, mode, header}));
        for (const box of header.boxes) {
          assert(box.width > 0 && box.x >= 0 && box.right <= width, JSON.stringify({width,mode,box}));
          assert(Math.abs(box.middle - header.boxes[0].middle) <= 2);
        }
        assert.equal(await page.getByRole('combobox').count(), 0);
        if (mode !== 'ml') {
          const action = mode === 'stopped' ? 'Start' : 'Stop';
          await page.getByRole('button',{name:action}).click();
          assert.equal(await page.locator('body').getAttribute('data-action'), action);
        }
        await page.getByRole('button',{name:'Close'}).click();
        assert.equal(await page.locator('body').getAttribute('data-closed'), 'yes');
      }
      await page.close();
    }
    console.log('Strategy detail: compact headers, visible controls, and unchanged default modal verified in Chromium.');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
