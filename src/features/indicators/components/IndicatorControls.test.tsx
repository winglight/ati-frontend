import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import IndicatorControls from './IndicatorControls';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const container = document.createElement('div');
document.body.appendChild(container);
let toggledBuiltin: string | null = null;
const view = render(
  <div>
    <IndicatorControls
      bars={[]}
      symbol="ES"
      timeframe="5m"
      onLayersChange={() => undefined}
      builtinIndicators={{
        schemaVersion: 'market_indicator_series.v1',
        symbol: 'ES',
        timeframe: '5m',
        revision: 1,
        asOf: '2026-09-14T00:00:00Z',
        series: [{
          id: 'rsi14',
          title: 'RSI 14',
          placement: 'separate',
          paneKey: 'rsi',
          style: 'line',
          color: '#7c3aed',
          points: []
        }, {
          id: 'atr14',
          title: 'ATR 14',
          placement: 'separate',
          paneKey: 'atr',
          style: 'line',
          color: '#d97706',
          points: []
        }]
      }}
      onToggleBuiltin={(id) => { toggledBuiltin = id; }}
    />
    <button type="button">Outside target</button>
  </div>,
  { container }
);

const indicatorButton = view.getByRole('button', { name: /^(指标|Indicators)$/ });
fireEvent.click(indicatorButton);
assert(Boolean(view.queryByRole('dialog', { name: /(指标选择器|Indicator picker)/ })), 'picker should open from its toolbar button');
assert(Boolean(view.queryByText('Built-in indicators')), 'picker should list built-in indicators');
fireEvent.click(view.getByRole('button', { name: 'Hide RSI 14' }));
assert(toggledBuiltin === 'rsi14', 'built-in indicators should be toggleable from the picker');
fireEvent.click(view.getByRole('button', { name: 'Hide ATR 14' }));
assert(toggledBuiltin === 'atr14', 'ATR should use the existing built-in indicator toggle');
fireEvent.click(view.getByRole('button', { name: 'Outside target' }));
assert(!view.queryByRole('dialog', { name: /(指标选择器|Indicator picker)/ }), 'click outside the picker should close it');

fireEvent.click(indicatorButton);
assert(Boolean(view.queryByRole('dialog', { name: /(指标选择器|Indicator picker)/ })), 'picker should reopen');
fireEvent.keyDown(document, { key: 'Escape' });
await waitFor(() => {
  assert(!view.queryByRole('dialog', { name: /(指标选择器|Indicator picker)/ }), 'Escape should close the picker globally');
  assert(document.activeElement === indicatorButton, 'Escape should restore focus to the Indicators button');
});

fireEvent.click(indicatorButton);
fireEvent.click(view.getByRole('button', { name: /Import indicator|导入指标/ }));
let editor = view.getByRole('dialog', { name: 'Import indicator' });
if (!(editor.parentElement instanceof HTMLElement)) throw new Error('import editor should have a backdrop');
fireEvent.click(editor.parentElement);
assert(!view.queryByRole('dialog', { name: 'Import indicator' }), 'clicking the import backdrop should close the dialog');

fireEvent.click(indicatorButton);
fireEvent.click(view.getByRole('button', { name: /Import indicator|导入指标/ }));
editor = view.getByRole('dialog', { name: 'Import indicator' });
const nameInput = editor.querySelector('input');
const sourceInput = editor.querySelectorAll('textarea')[1];
if (!(nameInput instanceof HTMLInputElement)) throw new Error('import editor should render a name input');
if (!(sourceInput instanceof HTMLTextAreaElement)) throw new Error('import editor should render a Pine source textarea');
fireEvent.change(sourceInput, {
  target: { value: '//@version=6\nindicator(title="Machine Learning: Lorentzian Classification", overlay=true)' }
});
assert(
  nameInput.value === 'Machine Learning: Lorentzian Classification',
  'named Pine title should automatically populate the indicator name'
);
const originalConfirm = window.confirm;
window.confirm = () => true;
fireEvent.keyDown(editor, { key: 'Escape' });
assert(!view.queryByRole('dialog', { name: 'Import indicator' }), 'Escape should close the import dialog');
window.confirm = originalConfirm;

fireEvent.click(indicatorButton);
fireEvent.click(view.getByRole('button', { name: /Manage library|管理指标库/ }));
let libraryDialog = view.getByRole('dialog', { name: 'Indicator library' });
if (!(libraryDialog.parentElement instanceof HTMLElement)) throw new Error('library dialog should have a backdrop');
fireEvent.click(libraryDialog.parentElement);
assert(!view.queryByRole('dialog', { name: 'Indicator library' }), 'clicking the library backdrop should close the dialog');

fireEvent.click(indicatorButton);
fireEvent.click(view.getByRole('button', { name: /Manage library|管理指标库/ }));
libraryDialog = view.getByRole('dialog', { name: 'Indicator library' });
fireEvent.keyDown(libraryDialog, { key: 'Escape' });
assert(!view.queryByRole('dialog', { name: 'Indicator library' }), 'Escape should close the library dialog');


// Built-in settings are a layer above the still-open picker, not an Escape
// shortcut that accidentally closes the picker (or fullscreen chart) below it.
fireEvent.click(indicatorButton);
const builtinTrigger = view.getByRole('button', { name: 'Configure RSI 14' });
builtinTrigger.focus();
fireEvent.click(builtinTrigger);
let builtinDialog = view.getByRole('dialog', { name: 'Settings for rsi14' });
fireEvent.keyDown(builtinDialog, { key: 'Escape' });
assert(!view.queryByRole('dialog', { name: 'Settings for rsi14' }), 'Escape closes built-in settings');
assert(Boolean(view.queryByRole('dialog', { name: /(指标选择器|Indicator picker)/ })), 'Escape preserves the underlying picker');
assert(document.activeElement === builtinTrigger, 'built-in settings restore focus');
fireEvent.click(builtinTrigger);
builtinDialog = view.getByRole('dialog', { name: 'Settings for rsi14' });
fireEvent.click(builtinDialog);
assert(Boolean(view.queryByRole('dialog', { name: 'Settings for rsi14' })), 'inside settings does not dismiss');
fireEvent.click(builtinDialog.parentElement!);
assert(!view.queryByRole('dialog', { name: 'Settings for rsi14' }), 'outside click closes built-in settings');
fireEvent.keyDown(document, { key: 'Escape' });

// All editor dismissal paths preserve the existing discard confirmation.
fireEvent.click(indicatorButton);
fireEvent.click(view.getByRole('button', { name: /Import indicator|导入指标/ }));
editor = view.getByRole('dialog', { name: 'Import indicator' });
fireEvent.change(editor.querySelector('input')!, { target: { value: 'Unsaved name' } });
window.confirm = () => false;
fireEvent.keyDown(document, { key: 'Escape' });
fireEvent.click(editor.parentElement!);
assert(Boolean(view.queryByRole('dialog', { name: 'Import indicator' })), 'declining discard preserves the draft for Escape and outside click');
window.confirm = () => true;
fireEvent.click(editor.parentElement!);
assert(!view.queryByRole('dialog', { name: 'Import indicator' }), 'confirmed discard closes the editor');
window.confirm = originalConfirm;

cleanup();
container.remove();
console.log('indicator picker dismissal tests passed');
