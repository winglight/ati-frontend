import {
  extractPineLibraryImports,
  extractPineTitle,
  unsupportedPineImportsDiagnostic
} from './pineSourceMetadata';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };

assert(
  extractPineTitle('indicator("Supertrend", overlay=true)') === 'Supertrend',
  'positional indicator title should be extracted'
);
assert(
  extractPineTitle('indicator(title="Machine Learning: Lorentzian Classification", shorttitle="ML")') === 'Machine Learning: Lorentzian Classification',
  'named indicator title should be extracted'
);
assert(
  extractPineTitle("strategy(title='Quoted \\'name\\'', overlay=true)") === "Quoted 'name'",
  'escaped title quotes should be decoded'
);

const imports = extractPineLibraryImports(`
import jdehorty/MLExtensions/2 as ml
import jdehorty/KernelFunctions/2 as kernels
`);
assert(imports.length === 2 && imports[0]?.alias === 'ml' && imports[1]?.alias === 'kernels', 'library imports and aliases should be extracted');
const diagnostic = unsupportedPineImportsDiagnostic('import jdehorty/MLExtensions/2 as ml', '0.2.2');
assert(diagnostic?.includes('does not resolve or load library source'), 'unsupported imports should produce one explicit diagnostic');

console.log('pine source metadata tests passed');
