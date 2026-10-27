/** Keep user-selected proportions across renderer teardown/data refreshes.
 * Capture before removing series: removing the last series destroys its pane.
 */
export interface SizedIndicatorPane {
  getHeight(): number;
  setStretchFactor(value: number): void;
}

export const captureIndicatorPaneLayout = (
  panes: SizedIndicatorPane[], keys: string[], previous: Map<string, number>
): Map<string, number> => {
  const total = panes.reduce((sum, pane) => sum + pane.getHeight(), 0);
  const result = new Map(previous);
  if (total > 0) panes.forEach((pane, index) => {
    const height = pane.getHeight();
    if (keys[index] && height > 0) result.set(keys[index], height / total);
  });
  return result;
};

export const restoreIndicatorPaneLayout = (
  panes: SizedIndicatorPane[], keys: string[], saved: Map<string, number>
): void => {
  // Factors, unlike independent pixel heights, cannot request more than the
  // chart's available space. Apply only after every pane has been created.
  panes.forEach((pane, index) => pane.setStretchFactor(saved.get(keys[index]) ?? (index === 0 ? 0.64 : 0.18)));
};
