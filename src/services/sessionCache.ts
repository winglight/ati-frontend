// Caches register cleanup without importing authentication or creating import cycles.
const clearers = new Set<() => void>();
let generation = 0;
export const registerSessionCache = (clear: () => void): void => { clearers.add(clear); };
export const getCacheGeneration = (): number => generation;
export const clearSessionCaches = (): void => {
  generation += 1;
  clearers.forEach((clear) => clear());
};
