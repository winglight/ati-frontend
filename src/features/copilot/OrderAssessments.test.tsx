import assert from 'node:assert/strict';
import {cleanup,render} from '@testing-library/react';
import {setLanguage} from '@i18n';
import OrderAssessments from './OrderAssessments';
try {
 setLanguage('zh');
 const view=render(<OrderAssessments items={[{assessmentId:'declared-risk-receipt',eventType:'ORDER_INTENT',mode:'REQUIRED',createdAt:1,result:{result:'BLOCK',answer:'<original native opinion>',reasonCodes:['LIMIT']}}]}/>);
 assert.match(view.container.textContent||'',/前置/);
 assert.match(view.container.textContent||'',/BLOCK/);
 assert.match(view.container.textContent||'',/declared-risk-receipt/);
 assert.equal(view.container.querySelector('original'),null,'Native text is escaped');
 view.rerender(<OrderAssessments status="UNAVAILABLE"/>);
 assert(view.getByRole('status'));
 view.rerender(<OrderAssessments items={[]}/>);assert.equal(view.container.textContent,'');
} finally {cleanup();setLanguage('en');}
