import assert from 'node:assert/strict';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import IBFlexSettings from './IBFlexSettings';
import type { BrokerAccountProfile } from '@services/brokerProfilesApi';
import i18n from '@i18n';

await i18n.changeLanguage('en');
const profile: BrokerAccountProfile = {
  profile_id: 'ibkr_paper', adapter_type: 'ibkr_paper', display_name: 'IB Paper',
  environment: 'PAPER', management_mode: 'deployment_singleton', enabled: true,
  installed: true, configured: true, active: true, lifecycle_status: 'ready',
  configuration_status: 'valid', config: {}, revision: 1, credentials: { configured: false }
};
const originalFetch = globalThis.fetch;
const requests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
let latest = profile;
let saved = 0;
let dirty = false;
try {
  globalThis.fetch = async (input, options) => {
    const body = JSON.parse(String(options?.body));
    requests.push({ url: String(input), headers: new Headers(options?.headers), body });
    latest = { ...latest, config: body.config, revision: latest.revision + 1,
      credentials: { configured: body.secret_action !== 'clear' } };
    return new Response(JSON.stringify(latest), { status: 200 });
  };
  const view = render(<IBFlexSettings profile={profile} token="user-fixture" readOnly={false}
    onDirtyChange={value => { dirty = value; }} onSaved={async () => { saved += 1; }} />);
  assert.equal(requests.length, 0, 'collapsed/read settings must not request the provider');
  fireEvent.change(view.getByLabelText('Flex Query ID'), { target: { value: '123' } });
  fireEvent.change(view.getByLabelText('Flex account allowlist (comma separated)'), { target: { value: 'DU1' } });
  const secret = view.getByLabelText('Flex Token') as HTMLInputElement;
  assert.equal(secret.type, 'password');
  fireEvent.change(secret, { target: { value: 'fixture-only-flex-token' } });
  assert(dirty);
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => assert.equal(saved, 1));
  assert.equal(secret.value, '');
  assert.equal(dirty, false);
  assert(requests[0].url.endsWith('/runtime/broker-accounts/ibkr_paper/flex'));
  assert.equal(requests[0].headers.get('If-Match'), '"1"');
  assert(requests[0].headers.get('Idempotency-Key'));
  assert.deepEqual(requests[0].body, { config: { ib_flex_query_id: '123', ib_flex_accounts: 'DU1' },
    secret_action: 'replace', secrets: { ib_flex_token: 'fixture-only-flex-token' } });
  view.rerender(<IBFlexSettings profile={latest} token="user-fixture" readOnly={false}
    onDirtyChange={value => { dirty = value; }} onSaved={async () => { saved += 1; }} />);
  fireEvent.submit(view.container.querySelector('form')!);
  await waitFor(() => assert.equal(saved, 2));
  assert.equal(requests[1].headers.get('If-Match'), '"2"');
  assert.equal(requests[1].body.secret_action, 'keep');
  assert.equal(requests[1].body.secrets, undefined);
  view.rerender(<IBFlexSettings profile={latest} token="user-fixture" readOnly={false}
    onDirtyChange={value => { dirty = value; }} onSaved={async () => { saved += 1; }} />);
  fireEvent.click(view.getByText('Clear Flex Token'));
  await waitFor(() => assert.equal(saved, 3));
  assert.equal(requests[2].body.secret_action, 'clear');
  assert.equal(requests[2].body.secrets, undefined);
} finally {
  globalThis.fetch = originalFetch;
  cleanup();
}
