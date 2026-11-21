import assert from 'node:assert/strict';
import {useState} from 'react';
import {cleanup, fireEvent, render} from '@testing-library/react';
import {setLanguage} from '@i18n';
import CopilotDock from './CopilotDock';
function Harness() {
  const [open, setOpen] = useState(false);
  return <><button onClick={() => setOpen(true)}>Open</button>
    <button>Page action</button>
    <CopilotDock id="test-copilot" open={open} onClose={() => setOpen(false)}><textarea aria-label="Draft"/></CopilotDock>
  </>;
}
try {
  await setLanguage('en');
  const view = render(<Harness/>), trigger = view.getByText('Open');
  trigger.focus(); fireEvent.click(trigger);
  assert(view.getByRole('complementary', {name:'Copilot'}));
  assert.equal(view.queryByRole('dialog'), null);
  const panel = view.getByRole('complementary');
  panel.getBoundingClientRect = () => ({top:108} as DOMRect);
  fireEvent.resize(window);
  assert.equal(panel.style.getPropertyValue('--ati-copilot-available-height'), `${window.innerHeight - 108}px`, 'Account/header space is deducted from available height');
  const input = view.getByLabelText('Draft'); input.focus();
  const nested = document.createElement('div'); nested.setAttribute('role','dialog'); document.body.append(nested);
  fireEvent.keyDown(window, {key:'Escape'}); assert(view.getByLabelText('Draft'));
  nested.remove(); fireEvent.keyDown(window, {key:'Escape'});
  assert.equal(view.queryByLabelText('Draft'), null); assert.equal(document.activeElement, trigger);
  fireEvent.click(trigger); fireEvent.click(view.getByText('Page action'));
  assert(view.getByRole('complementary'), 'Page controls stay usable while chatting');
  assert.equal(view.queryByRole('button', {name:/Minimize Copilot|Close Copilot/}),null);
  fireEvent.keyDown(window, {key:'Escape'});
  assert.equal(view.queryByRole('complementary'),null); assert.equal(document.activeElement,trigger);
} finally {cleanup();}
