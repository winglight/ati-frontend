const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const React = require('react');
const { JSDOM } = require('jsdom');
const { act } = React.act ? React : require('react-dom/test-utils');

const dom = new JSDOM('<div id="app"></div>', { url: 'http://localhost' });
global.window = dom.window;
global.document = dom.window.document;
global.IS_REACT_ACT_ENVIRONMENT = true;
const { createRoot } = require('react-dom/client');

const source = fs.readFileSync(path.resolve(__dirname, '../src/components/modals/NotificationSettingsModal.tsx'), 'utf8');
const transpiled = ts.transpileModule(source, {
  reportDiagnostics: true,
  fileName: 'NotificationSettingsModal.tsx',
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
});
assert.equal(transpiled.diagnostics.length, 0);

const defaults = { chrome: true, telegram: false, email: false };
const reply = 'copilot_reply';
const assessed = 'copilot_order_assessed';
let saved;
let serverData = {
  telegram: { enabled: false, botToken: '', chatId: '' },
  email: { enabled: false, address: '' },
  reminder: { startTime: '20:30', endTime: '22:30', browser: true, telegram: false },
  modules: { [reply]: { ...defaults }, [assessed]: { ...defaults } },
  moduleDefinitions: { [reply]: 'Copilot Replies', [assessed]: 'Assessments' },
};
const labels = { [reply]: { en: 'Copilot Replies' }, [assessed]: { en: 'Assessments' } };
const mockedModule = { exports: {} };
const mocks = {
  react: React,
  'react/jsx-runtime': require('react/jsx-runtime'),
  './Modal': ({ children, footer }) => React.createElement('section', null, children, footer),
  './NotificationSettingsModal.module.css': {},
  '@store/hooks': { useAppDispatch: () => action => { saved = action; }, useAppSelector: selector =>
    selector({ notificationSettings: { status: 'succeeded', data: serverData } }) },
  '@store/thunks/notificationSettings': { saveNotificationSettings: payload => payload },
  '@i18n': { useTranslation: () => ({ i18n: { language: 'en' } }) },
  '@utils/browserNotifications': { COPILOT_NOTIFICATION_LABELS: labels,
    isCopilotNotification: key => key in labels, hasBrowserNotificationSupport: () => false },
};
new Function('require', 'module', 'exports', transpiled.outputText)(name => {
  assert(Object.hasOwn(mocks, name), name);
  return mocks[name];
}, mockedModule, mockedModule.exports);
const Modal = mockedModule.exports.default;
const host = document.getElementById('app');
let root = createRoot(host);
const mount = () => act(() => root.render(React.createElement(Modal, { open: true, onClose: () => {} })));
const checkbox = channel => host.querySelector(`input[aria-label="Copilot Replies · ${channel}"]`);
const save = () => act(() => [...host.querySelectorAll('button')]
  .find(button => button.textContent === 'Save Settings').click());

mount();
assert.equal(checkbox('Chrome').checked, true);
assert.equal(checkbox('Telegram').checked, false);
assert.equal(checkbox('Email').checked, false);
act(() => checkbox('Telegram').click());
save();
assert.deepEqual(saved.modules[reply], { chrome: true, telegram: true, email: false });
assert.deepEqual(saved.modules[assessed], defaults);
act(() => checkbox('Email').click());
act(() => checkbox('Telegram').click());
save();
assert.deepEqual(saved.modules[reply], { chrome: true, telegram: false, email: true });
act(() => checkbox('Telegram').click());
save();
assert.deepEqual(saved.modules[reply], { chrome: true, telegram: true, email: true });

act(() => root.unmount());
serverData = { ...serverData, ...JSON.parse(JSON.stringify(saved)) };
root = createRoot(host);
mount();
assert.equal(checkbox('Chrome').checked, true);
assert.equal(checkbox('Telegram').checked, true);
assert.equal(checkbox('Email').checked, true);
assert.equal(host.querySelector('input[aria-label="Assessments · Telegram"]').checked, false);
act(() => root.unmount());
console.log('PASS: reply channels toggle independently, save, and reload from server settings without side effects');

const browserSource = fs.readFileSync(path.resolve(__dirname, '../src/utils/browserNotifications.ts'), 'utf8');
const browserModule = { exports: {} };
const browserCode = ts.transpileModule(browserSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;
new Function('require', 'module', 'exports', browserCode)(name => ({
  '@i18n': { language: 'en' },
  '@utils/notificationLocalization': { resolveNotificationContent: item => item },
})[name], browserModule, browserModule.exports);
const { copilotBrowserNotificationsEnabled, requestPermissionIfNeeded, showBrowserNotification } = browserModule.exports;
const allEvents = [reply, assessed, 'copilot_order_intercepted'];
for (const event of allEvents) {
  assert.equal(copilotBrowserNotificationsEnabled(event, null), true);
  assert.equal(copilotBrowserNotificationsEnabled(event, { modules: { [event]: { chrome: false } } }), false);
}
const delivered = [];
let permissionRequests = 0;
global.Notification = window.Notification = class {
  static permission = 'default';
  static async requestPermission() {
    permissionRequests++;
    await Promise.resolve();
    return this.permission = 'granted';
  }
  constructor(_, { data }) { delivered.push(data.event); }
};
Promise.all(allEvents.map(async event => {
  if (await requestPermissionIfNeeded()) showBrowserNotification({
    id: event, event, title: event, message: 'Fixture message', timestamp: new Date().toISOString(),
  });
})).then(() => {
  assert.equal(permissionRequests, 1);
  assert.deepEqual(delivered, allEvents);
}).catch(error => { console.error(error); process.exitCode = 1; });
