import type { ReportingScope } from './reportsApi';

export function reportMetricsAvailable(
  quality?: { status: string; metricStatus?: string }, scope?: ReportingScope,
): boolean {
  if (scope?.policy === 'paper_matched_only') {
    return scope.hasMatchedTrades && quality?.metricStatus === 'AVAILABLE'
      && (quality.status === 'COMPLETE' || quality.status === 'PARTIAL');
  }
  return quality?.status === 'COMPLETE';
}
