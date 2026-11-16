import assert from 'node:assert/strict';
import {cleanup,render} from '@testing-library/react';
import CopilotMarkdown,{identifierFactDisplays,roundDisplayNumbers} from './CopilotMarkdown';

assert.equal(roundDisplayNumbers('EMA 27718.750511146332; RSI 43.387031790806745; SL -1.995; TP 1,999.999'), 'EMA 27718.75; RSI 43.39; SL -2.00; TP 2,000.00');
assert.equal(roundDisplayNumbers('EMA is 123.456789 and RSI is 43.387031790806745.'),'EMA is 123.46 and RSI is 43.39.');
assert.equal(roundDisplayNumbers('v1.234567 version 1.234567 order 123.456789 file.py 2026-11-16T10:20:30.123456Z'), 'v1.234567 version 1.234567 order 123.456789 file.py 2026-11-16T10:20:30.123456Z');
const protectedValues=identifierFactDisplays([{operation:'value',display:'123.456789',sources:[{pointer:'/orders/0/orderId'}]}]);
assert.deepEqual(protectedValues,['123.456789']);
assert.deepEqual(identifierFactDisplays([{operation:'value',display:'1.234567',sources:[{pointer:'/bid'}]}]),[]);
const source='## Conditional plan\n\n| Stage | Trigger | Price |\n| --- | --- | --- |\n| **BUY** | Confirm | 101.234567 |\n| **SELL** | Reject | 99.999999 |\n| **SL** | Invalid | 98.125 |\n| **TP** | Target | 105.999 |\n\n- **Check** the close\n\n`execution=123.456789`\n\n```json\n{"id":123.456789}\n```\n\n[Source](https://example.com/123.456789)\n\n<img src=x onerror=alert(1)>\n\n[unsafe](javascript:alert(1))\n\n![tracking](https://example.com/private)\n\nReference 123.456789';
try{
 const view=render(<CopilotMarkdown protectedValues={protectedValues}>{source}</CopilotMarkdown>);
 assert(view.getByRole('heading',{name:'Conditional plan'}));
 assert.equal(view.getAllByRole('row').length,5);
 for(const [label,tone] of [['BUY','buy'],['SELL','sell'],['SL','stop'],['TP','target']]){
  assert.equal(view.getByText(label).closest('tr')?.getAttribute('data-tone'),tone);
 }
 assert(view.getByText('101.23'));assert(view.getByText('100.00'));assert(view.getByText('98.13'));assert(view.getByText('106.00'));
 assert(view.getByText('execution=123.456789'));assert(view.getByText('{"id":123.456789}'));
 assert(view.getByText('Reference 123.456789'));
 const link=view.getByRole('link',{name:'Source'});
 assert.equal(link.getAttribute('href'),'https://example.com/123.456789');assert.equal(link.getAttribute('rel'),'noopener noreferrer');
 assert.equal(view.queryByRole('link',{name:'unsafe'}),null);
 assert.equal(view.container.querySelector('img,script,iframe,[onerror]'),null);
 const table=view.getByRole('table'),scroll=table.parentElement!;
 scroll.scrollLeft=40;
 view.rerender(<CopilotMarkdown protectedValues={[...protectedValues]}>{source}</CopilotMarkdown>);
 assert.equal(view.getByRole('table'),table,'Unchanged facts preserve Markdown DOM across composer/stream renders');
 assert.equal(table.parentElement,scroll);assert.equal(scroll.scrollLeft,40);
 assert(source.includes('101.234567'),'Stored input stays untouched');
}finally{cleanup();}
