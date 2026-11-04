import assert from 'node:assert/strict';
import { buildMobileMonthCells } from './mobileCalendar';
for (let month = 1; month <= 12; month++) {
  const cells = buildMobileMonthCells([], `2026-${String(month).padStart(2,'0')}`);
  assert.equal(cells.length % 5, 0);
  for (const [index,cell] of cells.entries()) if(cell.date) {
    assert.equal((new Date(cell.date).getUTCDay()+6)%7,index%5);
    assert.notEqual(new Date(cell.date).getUTCDay(),0);
    assert.notEqual(new Date(cell.date).getUTCDay(),6);
  }
}
assert.equal(buildMobileMonthCells([], '2026-11')[0].date,'2026-11-02');
assert.equal(buildMobileMonthCells([], '2026-13').length,0);
