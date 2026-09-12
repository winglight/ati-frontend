import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const source = (path: string): string => readFileSync(path, 'utf8');

describe('Application realtime bootstrap contracts', () => {
  it('hydrates current auth and license state from the shared websocket', () => {
    const bootstrap = source('src/components/AppRealtimeBootstrap.tsx');
    assert.match(bootstrap, /name:\s*'ws'/);
    assert.match(bootstrap, /'auth\.current'/);
    assert.match(bootstrap, /'license\.snapshot'/);
    assert.match(bootstrap, /hydrateCurrentUser/);
    assert.match(bootstrap, /hydrateLicenseSnapshot/);
  });

  it('does not fetch auth or license snapshots during page initialization', () => {
    const activeSources = [
      'src/components/AppRealtimeBootstrap.tsx',
      'src/pages/OnboardingPage.tsx',
      'src/store/thunks/auth.ts',
      'src/store/thunks/initializeDashboard.ts',
      'src/services/authApi.ts',
      'src/services/licenseApi.ts'
    ].map(source).join('\n');

    assert.doesNotMatch(activeSources, /fetchCurrentUser|loadLicenseSnapshot|fetchLicenseSnapshot/);
    assert.doesNotMatch(activeSources, /\/api\/auth\/me|\/api\/license\/environment\/current/);
  });
});
