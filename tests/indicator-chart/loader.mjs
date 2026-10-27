import * as base from '../path-loader.mjs';
export async function resolve(specifier, context, next) {
  if (specifier === 'lightweight-charts' || specifier === '@i18n') return {url: new URL('./mock.mjs', import.meta.url).href, shortCircuit: true};
  return base.resolve(specifier, context, next);
}
export const load = base.load;
