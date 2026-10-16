import { store } from '@store/index';
import { browserSession } from './browserSession';
import { installGlobalFetchGuard } from './fetchGuard';
import { loginWithCredentials } from '@store/thunks/auth';
const token = (serial: number) => `e30.${btoa(JSON.stringify({ sub: 'fixture', exp: 4102444800, serial }))}.signature`;
const first = token(1), renewed = token(2);
const expired = true;
let accepted = false, refreshes = 0, accepts = 0;
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const eula = () => ({ version: 'v1', content: 'Fixture terms', accepted, accepted_version: accepted ? 'v1' : null });
window.fetch = async (input, init) => {
  const path = String(input);
  const authorization = new Headers(init?.headers).get('Authorization');
  if (path.includes('/api/login')) return response({ access_token: first });
  if (path.includes('/auth/refresh')) { refreshes++; return response({ access_token: renewed }); }
  if (path.includes('/eula/current')) return expired && authorization === `Bearer ${first}` ? response({}, 401) : response(eula());
  if (path.includes('/eula/accept')) {
    accepts++;
    if (authorization !== `Bearer ${renewed}`) throw new Error('Explicit consent must use refreshed access token');
    if (init?.body !== JSON.stringify({ agreed: true, version: 'v1' })) throw new Error('Version-bound consent required');
    accepted = true;
    return response(eula());
  }
  throw new Error('Unexpected fixture endpoint');
};
installGlobalFetchGuard(store); globalThis.fetch = window.fetch;
await store.dispatch(loginWithCredentials({ username: 'fixture', password: crypto.randomUUID(), acceptedEulaVersion: 'v1' }));
if (refreshes !== 1 || accepts !== 1 || store.getState().auth.consentStatus !== 'accepted' || store.getState().auth.token !== renewed || browserSession.getToken() !== renewed) {
  throw new Error('Preflight renewal and concurrent EULA checks must settle on explicitly accepted current session');
}
console.log('Explicit EULA acceptance survives preflight401/token renewal without stale-token POST or stale gate');
