import { pineTsToIndicatorRenderSpec } from './pineTsToIndicatorRenderSpec';

const assert = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };

const spec = pineTsToIndicatorRenderSpec({
  indicatorId: 'pinets-test',
  runtimeVersion: '0.9.31',
  dataRevision: 'r1',
  output: {
    title: 'PineTS Test',
    numericInputs: [21, 0.5],
    overlay: false,
    warnings: [],
    times: [1_704_067_200, 1_704_067_260],
    plots: {
      EMA: {
        title: 'EMA',
        options: { color: '#2196f3', linewidth: 2, style: 'line', overlay: false },
        data: [
          { time: 1_704_067_200_000, value: null },
          { time: 1_704_067_260_000, value: 102, options: { color: '#f00' } }
        ]
      },
      Buy: {
        title: 'Buy',
        options: { style: 'shape', location: 'BelowBar', overlay: false },
        data: [
          { time: 1_704_067_200_000, value: false },
          { time: 1_704_067_260_000, value: true, options: { shape: 'shape_triangle_up', color: '#0f0', text: 'B' } }
        ]
      },
      Level: {
        title: 'Level',
        options: { style: 'hline', color: '#999' },
        data: [{ time: 1_704_067_200_000, value: 50 }]
      },
      Colors: {
        options: { style: 'barcolor' },
        data: [
          { time: 1_704_067_200_000, value: true, options: { color: '#111' } },
          { time: 1_704_067_260_000, value: true, options: { color: '#222' } }
        ]
      }
    }
  }
});

assert(spec.runtime.id === 'pinets' && spec.runtime.version === '0.9.31', 'render spec should identify PineTS');
assert(spec.plots[0]?.points[1]?.time === 1_704_067_260, 'PineTS milliseconds should convert to chart seconds');
assert(spec.plots[0]?.points[1]?.color === '#f00', 'per-point plot colors should be retained');
assert(spec.markers[0]?.shape === 'arrowUp' && spec.markers[0]?.text === 'B', 'plotshape should become a chart marker');
assert(spec.horizontalLines[0]?.price === 50, 'hline should become a horizontal line');
assert(spec.barColors.join(',') === '#111,#222', 'barcolor output should align by timestamp');
assert(spec.panes.length === 2, 'non-overlay PineTS output should create an indicator pane');
assert(spec.panes[1]?.title === 'PineTS Test 21 0.5', 'pane title should include the effective numeric inputs');

const drawings = pineTsToIndicatorRenderSpec({
  indicatorId: 'drawing-test', runtimeVersion: '0.9.31', dataRevision: 'r2',
  output: {
    title: 'Drawings', overlay: true, warnings: [], times: [100, 200, 300],
    plots: {
      __lines__: { options: { style: 'drawing_line', overlay: true }, data: [{ time: 100_000, value: [{ id: 1, x1: 0, y1: 10, x2: 2, y2: 12, xloc: 'bi', color: '#f00', style: 'style_dashed', width: 2 }] }] },
      __boxes__: { options: { style: 'drawing_box', overlay: true }, data: [{ time: 100_000, value: [{ id: 2, left: 0, right: 2, top: 13, bottom: 9, xloc: 'bi', border_color: '#00f', bgcolor: '#00f3' }] }] },
      __labels__: { options: { style: 'label', overlay: true }, data: [{ time: 100_000, value: [{ id: 3, x: 1, y: 11, xloc: 'bi', text: 'BOS', color: '#0f0', textcolor: '#fff' }] }] },
      __tables__: { options: { style: 'table', overlay: true }, data: [{ time: 100_000, value: [{
        id: 4, position: 'top_right', columns: 2, rows: 2, bgcolor: '#1e293b', frame_color: '#38bdf8', frame_width: 1,
        border_color: '#0ea5e9', border_width: 1, merges: [{ startCol: 0, startRow: 0, endCol: 1, endRow: 0 }],
        cells: [
          [{ text: 'Trend Tracker', text_color: '#fff', text_halign: 'center' }, { text: '', _merged: true, _merge_parent: [0, 0] }],
          [{ text: 'Market Trend', text_color: '#fff' }, { text: 'STRONG DOWN', text_color: '#f00' }]
        ]
      }] }] }
    }
  }
});
assert(drawings.drawingLines[0]?.time2 === 300 && drawings.drawingLines[0]?.style === 'dashed', 'Pine line drawings should map bar indexes and style');
assert(drawings.drawingBoxes[0]?.backgroundColor === '#00f3', 'Pine boxes should retain their fill');
assert(drawings.drawingLabels[0]?.text === 'BOS', 'Pine labels should retain their text');
assert(drawings.tables[0]?.position === 'top_right' && drawings.tables[0]?.cells[0]?.[0]?.colSpan === 2, 'Pine tables should retain position and merged cells');
assert(drawings.tables[0]?.cells[1]?.[1]?.textColor === '#f00', 'Pine table cell styling should be retained');
assert(drawings.diagnostics.unsupported.length === 0, 'supported Pine drawing objects should not report compatibility warnings');

console.log('PineTS render-spec adapter tests passed');
