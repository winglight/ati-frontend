import assert from 'node:assert/strict';
import {act,cleanup,fireEvent,render} from '@testing-library/react';
import {setLanguage} from '@i18n';
import CoverageNotes from './CoverageNotes';

try{
  setLanguage('en');
  const view=render(<CoverageNotes missingInputs={['MARKET_INDICATORS_TOO_LARGE']} limitations={['Selected historical window only.']}/>);
  const summary=view.getByText('Data coverage and limitations (2)');
  const details=summary.closest('details');
  assert(details&&!details.open,'Coverage notes start collapsed');
  assert.equal(view.queryByRole('alert'),null);
  assert.equal(view.queryByText('MARKET_INDICATORS_TOO_LARGE'),null);
  fireEvent.click(summary);
  assert(details.open,'Coverage notes expand with the native accessible disclosure');
  assert(view.getByText('The indicator snapshot exceeded the evidence size limit for this saved answer.'));
  assert(view.getByText('Selected historical window only.'));
  await act(async()=>{setLanguage('zh');});
  assert(view.getByText('数据覆盖与限制（2）'));
  assert(view.getByText('此条历史回答的指标快照超过证据大小上限，未纳入分析。'));
  view.rerender(<CoverageNotes missingInputs={[]} limitations={[]}/>);
  assert.equal(view.container.childElementCount,0,'No empty coverage warning is rendered');
}finally{cleanup();}
