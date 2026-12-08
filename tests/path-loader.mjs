import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const frontendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const reduxToolkitUrl = pathToFileURL(require.resolve('@reduxjs/toolkit')).href;
const outputRoots = ['.broker-tests-dist', '.tests-dist'];
const aliases = new Map([
  ['@i18n', 'i18n/index.js'],
  ['@router', 'router/index.js']
]);
const aliasPrefixes = new Map([
  ['@i18n/', 'i18n/'],
  ['@components/', 'components/'],
  ['@features/', 'features/'],
  ['@pages/', 'pages/'],
  ['@router/', 'router/'],
  ['@services/', 'services/'],
  ['@store/', 'store/'],
  ['@styles/', 'styles/'],
  ['@utils/', 'utils/']
]);

const outputRootForParent = (parentURL) => {
  const parentPath = parentURL?.startsWith('file:') ? fileURLToPath(parentURL) : '';
  return outputRoots.find((root) => parentPath.includes(`${path.sep}${root}${path.sep}`)) ?? '.broker-tests-dist';
};

const compiledAliasPath = (specifier, parentURL) => {
  const outputRoot = outputRootForParent(parentURL);
  if (specifier === '@ui-kit' || specifier.startsWith('@ui-kit/')) {
    if (outputRoot === '.tests-dist') {
      const suffix = specifier === '@ui-kit' ? 'index.js' : `${specifier.slice('@ui-kit/'.length)}.js`;
      return path.join(frontendRoot, outputRoot, 'packages/ui-kit/src', suffix);
    }
    return path.join(frontendRoot, outputRoot, 'types/ui-kit.js');
  }
  const exact = aliases.get(specifier);
  let relative = exact;
  if (!relative) {
    for (const [prefix, target] of aliasPrefixes) {
      if (specifier.startsWith(prefix)) {
        relative = `${target}${specifier.slice(prefix.length)}`;
        break;
      }
    }
  }
  if (!relative) return null;
  if (!path.extname(relative)) relative += '.js';
  const sourcePrefix = outputRoot === '.tests-dist' ? 'src' : '';
  return path.join(frontendRoot, outputRoot, sourcePrefix, relative);
};

export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@reduxjs/toolkit') {
    const source = `import pkg from ${JSON.stringify(reduxToolkitUrl)};
export const createSlice = pkg.createSlice;
export const createAsyncThunk = pkg.createAsyncThunk;
export const configureStore = pkg.configureStore;
export const isAnyOf = pkg.isAnyOf;`;
    return {
      url: `data:text/javascript,${encodeURIComponent(source)}`,
      shortCircuit: true
    };
  }
  if (specifier.endsWith('.css')) {
    return {
      url: `data:text/javascript,${encodeURIComponent('export default new Proxy({}, { get: (_, key) => String(key) });')}`,
      shortCircuit: true
    };
  }
  const aliasPath = compiledAliasPath(specifier, context.parentURL);
  if (aliasPath) {
    return { url: pathToFileURL(aliasPath).href, shortCircuit: true };
  }
  if (specifier.endsWith('.json') && context.parentURL?.startsWith('file:')) {
    const resolved = new URL(specifier, context.parentURL);
    const compiledPath = fileURLToPath(resolved);
    if (!existsSync(compiledPath)) {
      for (const root of outputRoots) {
        const marker = `${path.sep}${root}${path.sep}`;
        if (compiledPath.includes(marker)) {
          const relativePath = compiledPath.split(marker)[1];
          const sourceRelativePath = relativePath.startsWith(`src${path.sep}`)
            ? relativePath.slice(`src${path.sep}`.length)
            : relativePath;
          const sourcePath = path.join(frontendRoot, 'src', sourceRelativePath);
          if (existsSync(sourcePath)) {
            return { url: pathToFileURL(sourcePath).href, shortCircuit: true };
          }
        }
      }
    }
  }
  if (
    (specifier.startsWith('./') || specifier.startsWith('../')) &&
    !path.extname(specifier) &&
    context.parentURL?.startsWith('file:')
  ) {
    const candidate = new URL(`${specifier}.js`, context.parentURL);
    if (existsSync(fileURLToPath(candidate))) {
      return { url: candidate.href, shortCircuit: true };
    }
    const directoryIndex = new URL(`${specifier}/index.js`, context.parentURL);
    if (existsSync(fileURLToPath(directoryIndex))) {
      return { url: directoryIndex.href, shortCircuit: true };
    }
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.startsWith('data:text/javascript,')) {
    return { format: 'module', source: decodeURIComponent(url.split(',')[1]), shortCircuit: true };
  }
  if (url.endsWith('.json')) {
    return {
      format: 'module',
      source: `export default ${readFileSync(fileURLToPath(url), 'utf8')};`,
      shortCircuit: true
    };
  }
  const result = await nextLoad(url, context);
  // App route integration tests execute Vite modules directly under Node.
  if (result.format === 'module' && url.startsWith('file:') && url.includes('/.tests-dist/')) {
    return { ...result, source: `import.meta.env = { DEV: false, MODE: 'test' };\n${result.source}` };
  }
  return result;
}
