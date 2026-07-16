import { readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const outputRoot = resolve(process.argv[2] ?? '.tests-dist');

const discoverTests = async (directory) => {
  const entries = await readdir(directory, { withFileTypes: true });
  const tests = [];
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      tests.push(...(await discoverTests(path)));
    } else if (entry.isFile() && entry.name.endsWith('.test.js')) {
      tests.push(path);
    }
  }
  return tests;
};

const tests = (await discoverTests(outputRoot)).sort();
if (!tests.length) {
  throw new Error(`No compiled tests found under ${outputRoot}`);
}

const loader = resolve('tests/path-loader.mjs');
const testEnvironment = resolve('tests/test-environment.mjs');
for (const test of tests) {
  const result = spawnSync(
    process.execPath,
    ['--experimental-specifier-resolution=node', '--loader', loader, '--import', testEnvironment, test],
    { stdio: 'inherit', env: process.env }
  );
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.log(`Executed ${tests.length} compiled frontend test files`);
