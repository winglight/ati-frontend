export interface PineLibraryImport {
  path: string;
  alias: string | null;
}

const DECLARATION_TITLE_PATTERN =
  /(?:indicator|strategy|library)\s*\(\s*(?:title\s*=\s*)?(["'])([^"'\\]*(?:\\.[^"'\\]*)*)\1/i;

export const extractPineTitle = (source: string): string | null => {
  const rawTitle = source.match(DECLARATION_TITLE_PATTERN)?.[2]?.trim();
  if (!rawTitle) return null;
  return rawTitle.replace(/\\([\\"'])/g, '$1');
};

export const extractPineVersion = (source: string): '5' | '6' | 'unknown' => {
  const version = source.match(/@version\s*=\s*(\d+)/)?.[1];
  return version === '5' || version === '6' ? version : 'unknown';
};

export const extractPineLibraryImports = (source: string): PineLibraryImport[] => {
  const imports: PineLibraryImport[] = [];
  const pattern = /^\s*import\s+([\w.-]+\/[\w.-]+\/\d+)(?:\s+as\s+([A-Za-z_]\w*))?\s*(?:\/\/.*)?$/gm;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source)) !== null) {
    imports.push({ path: match[1]!, alias: match[2] ?? null });
  }
  return imports;
};

export const unsupportedPineImportsDiagnostic = (source: string, runtimeVersion: string): string | null => {
  const imports = extractPineLibraryImports(source);
  if (!imports.length) return null;
  const labels = imports.map((item) => item.alias ? `${item.path} as ${item.alias}` : item.path).join(', ');
  return `Pine library imports are not supported by Resin ${runtimeVersion}. The runtime parses import declarations but does not resolve or load library source: ${labels}. Inline the required library code or use a runtime with Pine library resolution support.`;
};
