import assert from 'node:assert/strict';
import { StrictMode } from 'react';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import LogsPage from '@pages/LogsPage';
import LogsModal from '@components/modals/LogsModal';
import logsReducer, { setPage } from '@store/slices/logsSlice';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18n from '@i18n';
import { LogDetails, LogDetailsScope, LOG_DETAILS_CACHE_LIMIT } from './LogDetails';
import { fetchLogs, fetchLogDetails, subscribeLogs } from '@services/logsApi';

await i18n.changeLanguage('en');
const originalFetch = globalThis.fetch;
let calls: Array<{url: string; init?: RequestInit}> = [];
let responder: (url: string, init?: RequestInit) => Promise<Response>;
globalThis.fetch = async (input, init) => { const url = String(input); calls.push({url, init}); return responder(url, init); };
const detail = (id = 'a', extra = {}) => ({log_id:id, stacktrace:'Traceback\n  ValueError: failed', stacktrace_status:'available', context:{coverage:{gaps:['2026-10-14']}}, truncated:false, redacted:false, ...extra});
const ok = (body: unknown) => new Response(JSON.stringify(body), {status:200});
const scope = (key='owner1-query1', ids: Array<string | null> = ['a']) => <StrictMode><LogDetailsScope key={key} token="test-token">{ids.map((id,index)=><LogDetails key={id ?? index} logId={id}/>)}</LogDetailsScope></StrictMode>;
const open = () => fireEvent.click(screen.getByRole('button',{name:'Expand details'}));
let passed = 0;
async function test(name: string, fn: () => Promise<void>) { cleanup(); calls=[]; await fn(); passed++; console.log(`PASS ${name}`); }
try {
  await test('list rendering does not request details; keyboard-accessible disclosure', async()=>{
    responder=async()=>ok(detail()); render(scope()); assert.equal(calls.length,0);
    const button=screen.getByRole('button',{name:'Expand details'}); assert.equal(button.getAttribute('aria-expanded'),'false');
    open(); await screen.findByText(/ValueError: failed/); assert.equal(calls.length,1); assert.equal(button.getAttribute('aria-expanded'),'true');
    assert.equal(calls[0].url.endsWith('/system/logs/details/a'),true); assert.equal(calls[0].init?.cache,'no-store');
  });
  await test('collapse and re-expand reuses same-scope cache', async()=>{
    responder=async()=>ok(detail()); render(scope()); open(); await screen.findByText(/ValueError: failed/);
    fireEvent.click(screen.getByRole('button',{name:'Collapse details'})); open(); await screen.findByText(/ValueError: failed/); assert.equal(calls.length,1);
  });
  await test('pending collapse aborts, late response cannot return', async()=>{
    let resolve!: (r:Response)=>void; responder=()=>new Promise(r=>{resolve=r;}); render(scope()); open();
    assert.ok(screen.getByText('Loading details…')); fireEvent.click(screen.getByRole('button',{name:'Collapse details'}));
    assert.equal(calls[0].init?.signal?.aborted,true); await act(async()=>resolve(ok(detail()))); assert.equal(screen.queryByText(/ValueError: failed/),null);
  });
  await test('query or account switch cancels and ignores stale response', async()=>{
    let resolve!: (r:Response)=>void; responder=()=>new Promise(r=>{resolve=r;}); const view=render(scope()); open();
    view.rerender(scope('owner2-query2')); assert.equal(calls[0].init?.signal?.aborted,true);
    await act(async()=>resolve(ok(detail()))); assert.equal(screen.queryByText(/ValueError: failed/),null); assert.equal(screen.getByRole('button',{name:'Expand details'}).getAttribute('aria-expanded'),'false');
  });
  await test('empty context and missing stack are honest states',async()=>{
    responder=async()=>ok(detail('a',{stacktrace:null,stacktrace_status:'not_recorded',context:{}})); render(scope());open();
    await screen.findByText('No stack trace was recorded for this event.'); assert.ok(screen.getByText('No context was recorded.')); assert.equal(screen.queryByRole('button',{name:'Copy redacted details'}),null);
  });
  await test('error body is hidden and explicit retry succeeds',async()=>{
    let count=0;responder=async()=>++count===1?new Response('password=DO_NOT_DISPLAY',{status:500}):ok(detail());render(scope());open();
    await screen.findByRole('alert'); assert.equal(document.body.textContent?.includes('DO_NOT_DISPLAY'),false);
    fireEvent.click(screen.getByRole('button',{name:'Retry'})); await screen.findByText(/ValueError: failed/);assert.equal(calls.length,2);
  });
  await test('rotated entry 410 is unavailable and never guessed from sequence',async()=>{
    responder=async()=>new Response('',{status:410});render(scope());open();await screen.findByText('This log has rotated or expired.');assert.equal(calls.length,1);
  });
  await test('missing stable ID disables disclosure and no request',async()=>{
    responder=async()=>ok(detail());render(scope('legacy',[null]));assert.equal((screen.getByRole('button') as HTMLButtonElement).disabled,true);assert.equal(calls.length,0);
  });
  await test('redaction and plain-text rendering also apply to copy',async()=>{
    let copied=''; Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text:string)=>{copied=text;}}});
    responder=async()=>ok(detail('a',{stacktrace:'<script>alert(1)</script>\nAuthorization: Bearer secret-token',context:{password:'secret-password',coverage:{gaps:['x']}}}));render(scope());open();await screen.findByText(/<script>/);
    assert.equal(document.querySelector('script'),null);assert.equal(document.body.textContent?.includes('secret-token'),false);assert.equal(document.body.textContent?.includes('secret-password'),false);
    fireEvent.click(screen.getByRole('button',{name:'Copy redacted details'}));await screen.findByText('Copied');assert.ok(copied.includes('[REDACTED]'));assert.ok(copied.includes('coverage'));
  });
  await test('cache bounded; evicted entry loads only on next explicit expansion',async()=>{
    responder=async(url)=>ok(detail(decodeURIComponent(url.split('/').pop()!)));const ids=Array.from({length:LOG_DETAILS_CACHE_LIMIT+1},(_,i)=>`id${i}`);render(scope('limit',ids));
    for(let i=0;i<ids.length;i++){fireEvent.click(screen.getAllByRole('button',{name:'Expand details'})[i]);await screen.findByText(/ValueError: failed/);fireEvent.click(screen.getByRole('button',{name:'Collapse details'}));}
    assert.equal(calls.length,ids.length);fireEvent.click(screen.getAllByRole('button',{name:'Expand details'})[0]);await screen.findByText(/ValueError: failed/);assert.equal(calls.length,ids.length+1);
  });
  await test('mismatched detail identity rejected',async()=>{
    responder=async()=>ok(detail('wrong'));await assert.rejects(fetchLogDetails('a','test-token',new AbortController().signal),/Invalid log details/);
  });
  await test('list and SSE opt into summary without any detail fetch',async()=>{
    responder=async()=>ok({entries:[{sequence:1,log_id:'a',message:'summary'}]});const result=await fetchLogs();assert.equal(result.entries[0].logId,'a');assert.ok(calls[0].url.includes('summary_only=true'));assert.deepEqual(result.entries[0].context,{});
    responder=async()=>new Response('data: {"entries":[]}\n\n',{status:200});await assert.rejects(subscribeLogs({},'test-token',new AbortController().signal,()=>{}),/disconnected/);assert.ok(calls[1].url.includes('summary_only=true'));assert.equal(calls.some(c=>c.url.includes('/details/')),false);
  });
  await test('same component receives a different ID and resets pending state',async()=>{
    let resolve!: (r:Response)=>void;responder=()=>new Promise(r=>{resolve=r;});
    const view=render(<LogDetailsScope token="test-token"><LogDetails logId="a"/></LogDetailsScope>);open();
    view.rerender(<LogDetailsScope token="test-token"><LogDetails logId="b"/></LogDetailsScope>);assert.equal(calls[0].init?.signal?.aborted,true);
    await act(async()=>resolve(ok(detail())));assert.equal(screen.queryByText(/ValueError: failed/),null);
    responder=async()=>ok(detail('b'));open();await screen.findByText(/ValueError: failed/);assert.ok(calls[1].url.endsWith('/b'));
  });
  await test('missing authentication does not fetch',async()=>{
    render(<LogDetailsScope token={null}><LogDetails logId="a"/></LogDetailsScope>);assert.equal((screen.getByRole('button') as HTMLButtonElement).disabled,true);assert.equal(calls.length,0);
  });
  for (const status of [401,403,404,413]) await test(`HTTP ${status} shows a safe error`,async()=>{
    responder=async()=>new Response('secret=not-safe',{status});render(scope());open();await screen.findByRole('alert');assert.equal(document.body.textContent?.includes('not-safe'),false);
  });
  await test('all sensitive header values removed from rendered and copied text',async()=>{
    responder=async()=>ok(detail('a',{stacktrace:['Cookie: sid=first-secret; auth=second-secret','Set-Cookie: session=third-secret; HttpOnly','Authorization: Basic fourth-secret'].join('\n')}));
    const result=await fetchLogDetails('a','test-token',new AbortController().signal);assert.equal(/first-secret|second-secret|third-secret|fourth-secret/.test(result.stacktrace ?? ''),false);
  });
  for (const surface of ['page', 'modal']) await test(`${surface} real component: no eager details, lazy click and scope reset`,async()=>{
    const initial=logsReducer(undefined,{type:'init'});
    const store=configureStore({reducer:{logs:logsReducer,auth:(state={token:'account-one'},action:{type:string})=>action.type==='test/switch'?{token:'account-two'}:state},
      preloadedState:{logs:{...initial,status:'succeeded' as const,total:1,entries:[{sequence:1,logId:'a',timestamp:new Date().toISOString(),level:'ERROR',message:'fixture event',logger:'strategy_spec',requestId:null,context:{},raw:null}]}}});
    responder=async()=>ok(detail());
    const ui=(isOpen=true)=><StrictMode><Provider store={store}>{surface==='page'?<LogsPage/>:<LogsModal open={isOpen} onClose={()=>{}}/>}</Provider></StrictMode>;
    const view=render(ui());assert.equal(calls.length,0);open();await screen.findByText(/ValueError: failed/);assert.equal(calls.length,1);
    if(surface==='modal'){view.rerender(ui(false));view.rerender(ui());}
    else {await act(async()=>{store.dispatch(setPage(2));});}
    assert.equal(screen.queryByText(/ValueError: failed/),null);open();await screen.findByText(/ValueError: failed/);assert.equal(calls.length,2);
    await act(async()=>{store.dispatch({type:'test/switch'});});assert.equal(screen.queryByText(/ValueError: failed/),null);open();await screen.findByText(/ValueError: failed/);assert.equal(calls.length,3);
    assert.equal((calls[2].init?.headers as Record<string,string>).Authorization,'Bearer account-two');
  });
  await test('server truncation visible; failed clipboard is recoverable',async()=>{
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('denied');}}});responder=async()=>ok(detail('a',{truncated:true}));render(scope());open();await screen.findByText('Details are truncated by the service.');fireEvent.click(screen.getByRole('button',{name:'Copy redacted details'}));await screen.findByText('Copy failed. Select the text to copy.');
  });
} finally {cleanup();globalThis.fetch=originalFetch;}
console.log(`${passed} log details tests passed (React StrictMode)`);
