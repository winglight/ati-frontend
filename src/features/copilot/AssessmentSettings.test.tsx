import assert from 'node:assert/strict';
import {act,cleanup,fireEvent,render,waitFor} from '@testing-library/react';
import {setLanguage} from '@i18n';
import AssessmentSettings from './AssessmentSettings';
const original=globalThis.fetch;
let value={mode:'OFF',assets:['STOCK','OPTIONS'],timeoutSeconds:20,ttlSeconds:60,revision:4};
const writes:Record<string,unknown>[]=[];
let recommendation={minimumRewardRisk:'2',revision:0};
const recommendationWrites:Record<string,unknown>[]=[];
let unknown=false;
globalThis.fetch=async(input,init)=>{
 if(String(input).endsWith('/copilot/recommendation-settings')){
  if(init?.method==='POST'){
   const body=JSON.parse(String(init.body));recommendationWrites.push(body);
   recommendation={minimumRewardRisk:body.minimumRewardRisk,revision:recommendation.revision+1};
  }
  return new Response(JSON.stringify(recommendation),{headers:{'Content-Type':'application/json'}});
 }
 if(init?.method==='PUT'){
  const body=JSON.parse(String(init.body));writes.push(body);
  value={...value,...body,revision:value.revision+1};
  if(unknown)throw new Error('Synthetic response lost');
 }
 return new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
};
try{
 setLanguage('zh');const closed=()=>undefined;
 const view=render(<AssessmentSettings open onClose={closed} token="fixture" ownerKey="fixture-owner"/>);
 await waitFor(()=>assert(!(view.getByRole('checkbox') as HTMLInputElement).disabled));
 assert.equal((view.getByRole('checkbox') as HTMLInputElement).checked,false);
 const ratio=view.getByRole('spinbutton',{name:'最低毛收益风险比'}) as HTMLInputElement;
 assert.equal(ratio.value,'2');
 assert.equal(ratio.disabled,false,'The recommendation setting is available when AI order assessment is disabled');
 fireEvent.change(ratio,{target:{value:'1.4'}});
 fireEvent.click(view.getByRole('checkbox'));fireEvent.change(view.getByRole('combobox'),{target:{value:'PRE'}});
 fireEvent.click(view.getByRole('button',{name:'保存'}));
 await waitFor(()=>assert.equal(writes.length,1));
 assert.deepEqual(recommendationWrites,[{minimumRewardRisk:'1.4',expectedRevision:0}]);
 assert.deepEqual(writes[0],{mode:'REQUIRED',assets:['STOCK','OPTIONS'],timeoutSeconds:20,ttlSeconds:60,expectedRevision:4});
 view.rerender(<AssessmentSettings open={false} onClose={closed} token="fixture" ownerKey="fixture-owner"/>);
 view.rerender(<AssessmentSettings open onClose={closed} token="fixture" ownerKey="fixture-owner"/>);
 await waitFor(()=>assert(!(view.getByRole('combobox') as HTMLSelectElement).disabled));
 assert.equal((view.getByRole('spinbutton') as HTMLInputElement).value,'1.4');
 fireEvent.change(view.getByRole('combobox'),{target:{value:'POST'}});unknown=true;
 fireEvent.click(view.getByRole('button',{name:'保存'}));
 await waitFor(()=>assert(view.getByText(/保存结果尚未确认/)));
 assert.equal(writes[1].mode,'ADVISORY');
 view.rerender(<AssessmentSettings open={false} onClose={closed} token="fixture" ownerKey="fixture-owner"/>);
 view.rerender(<AssessmentSettings open onClose={closed} token="fixture" ownerKey="fixture-owner"/>);
 await waitFor(()=>assert(!(view.getByRole('combobox') as HTMLSelectElement).disabled));
 assert.equal(writes.length,2,'Reopening recovers saved state without replaying a write');
 assert.equal(recommendationWrites.length,1,'Changing the assessment policy leaves the saved recommendation threshold in place');
 assert.equal((view.getByRole('combobox') as HTMLSelectElement).value,'POST');
 await act(async()=>undefined);
}finally{cleanup();globalThis.fetch=original;setLanguage('en');}
