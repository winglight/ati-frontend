import type { LogEntry } from '../services/logsApi';

// The source module is the log file's identity, not its Python logger name.
// Retain the legacy logger fallback only for servers without source metadata.
export const matchesLogModule = (entry: Pick<LogEntry, 'module' | 'logger'>, tokens: string[]): boolean => {
  if (tokens.length === 0) return true;
  const source = entry.module?.trim().toLowerCase();
  if (source) return tokens.some((token) => token === source);
  const logger = (entry.logger ?? '').trim().toLowerCase();
  return tokens.some((token) => logger.includes(token));
};
