import {act, cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import i18n from '@i18n';
import OptimizationReports from './OptimizationReports';

const assert=(condition:unknown,message:string)=>{if(!condition) throw new Error(message);};
const saved=globalThis.fetch;
const task={id:'private-task',revision:4,environment:'PAPER',enabled:true,config:{name:'Breakout',symbol:'MNQ',mode:'scheduled',interval:15,timeframe:'5m',session:'ETH',prompt:'Original instructions'}};
const json=(data:unknown)=>new Response(JSON.stringify(data),{status:200});
const posts:Record<string,unknown>[]=[];
let study={};
globalThis.fetch=async(input,init)=>{
  const path=new URL(String(input),'http://localhost').pathname;
  if(path.endsWith('/availability'))return json({available:4});
  if(path.endsWith('/automation/tasks'))return json({items:[task]});
  if(path.endsWith('/prompt-studies')&&init?.method!=='POST')return json({items:[]});
  if(init?.method==='POST'){
    const body=JSON.parse(String(init.body));
    posts.push(body);
    if(path.endsWith('/prompt-studies')){
      study={id:'private-study',name:'Breakout',phase:'development',created:100,revision:1,plan:body,
        prompt:task.config.prompt,candidate:'New entry',pairs:[]};
      return json(study);
    }
    if(path.endsWith('/prompt-studies/private-study')){
      const arm={signal:'HOLD',watches:0,answer:'No entry'};
      return json({...study,revision:3,phase:'validation',pairs:[{at:123,phase:'development',prompt:arm,candidate:{...arm,
        signal:'IMMEDIATE',side:'buy',entryPrice:'100',stopLossPrice:'99',takeProfitPrices:['102'],answer:'Breakout confirmed'}}]});
    }
  }
  throw new Error('Unexpected request '+path);
};
try{
  await act(async()=>{await i18n.changeLanguage('en');});
  render(<OptimizationReports token="local" period={{grain:'month',anchorDate:'2026-12-19'}}
    locationParams={new URLSearchParams('tab=optimization&route=copilot')}/>);
  const launch=await screen.findByRole('button',{name:'Plan prompt comparison'});
  assert(screen.getByRole('link',{name:'Breakout'}).getAttribute('href')?.includes('automation=private-task'),'named link');
  launch.focus();fireEvent.click(launch);
  const modal=within(screen.getByRole('dialog'));
  fireEvent.change(modal.getByLabelText(/Entry instructions/),{target:{value:'Wait for a breakout'}});
  fireEvent.click(modal.getByText('Preview candidate'));
  assert(modal.getByText(/Wait for a breakout/).textContent?.includes('Original instructions'),'candidate preserves original');
  assert(posts.length===0,'preview must be free');
  fireEvent.click(modal.getByText('Save plan only'));
  const run=await screen.findByRole('button',{name:/Historical replay .*Run one pair/});
  assert(posts.length===1&&posts[0].revision===4&&posts[0].entry==='Wait for a breakout','save without inference');
  fireEvent.click(run);
  await screen.findByText('Breakout confirmed');
  assert(posts[1]?.action==='pair'&&posts[1]?.revision===1,'versioned single pair');
  assert(!screen.queryByText('Save disabled copy'),'no premature handoff');
  assert(!document.body.textContent?.includes('private-'),'internal identifiers are hidden');
  fireEvent.click(screen.getByText('End and keep original'));
  fireEvent.keyDown(document,{key:'Escape'});
  assert(!screen.queryByRole('dialog')&&posts.length===2,'escape cancels review');
}finally{cleanup();globalThis.fetch=saved;}
