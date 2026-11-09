import assert from 'node:assert/strict';
import {test} from 'node:test';
import {configureStore} from '@reduxjs/toolkit';
import {Provider} from 'react-redux';
import {MemoryRouter} from 'react-router-dom';
import {cleanup, fireEvent, render, waitFor} from '@testing-library/react';
import {store, type RootState} from '@store/index';
import documentationReducer from '@store/slices/documentationSlice';
import logsReducer from '@store/slices/logsSlice';
import DocumentationPage from './DocumentationPage';
import LogsPage from './LogsPage';

function recoveryStore() {
  const base=store.getState();
  return configureStore({reducer:(state: RootState = base, action) => ({...state,
    documentation: documentationReducer(state.documentation,action), logs: logsReducer(state.logs,action)})});
}

test('disabled production API docs preserve usable help navigation', async () => {
  const previous=globalThis.fetch;
  let calls=0;
  globalThis.fetch=async()=>{calls++;return new Response('{}',{status:404});};
  const local=recoveryStore();
  const view=render(<Provider store={local}><MemoryRouter><DocumentationPage /></MemoryRouter></Provider>);
  try {
    assert.equal(view.getByRole('link',{name:/Strategy library|策略库/}).getAttribute('href'),'/spec-runtime');
    assert.equal(calls,0,'usage guidance must not request hidden API schemas');
    fireEvent.click(view.getByRole('button',{name:/REST API/}));
    await waitFor(()=>assert(view.getByRole('heading',{name:/Help & development documentation|帮助与开发文档/})));
    assert.equal(calls,1,'API documentation is read only after opening its section');
    assert.equal(view.queryByText(/Unable to load page|无法加载页面/),null);
  } finally {cleanup();globalThis.fetch=previous;}
});

test('logs recover from aggregate scan limit by explicit real-module selection', async () => {
  const previous=globalThis.fetch, calls: string[]=[];
  globalThis.fetch=async input=>{
    const url=new URL(String(input),'http://localhost');calls.push(url.search);
    return url.searchParams.get('module')==='algo_trader_backend'
      ? new Response(JSON.stringify({entries:[],pagination:{page:1,page_size:100,total:0,has_next:false},available_modules:['algo_trader_backend']}))
      : new Response(JSON.stringify({detail:{code:'log_query_scan_limit',available_modules:['algo_trader_backend']}}),{status:413});
  };
  const local=recoveryStore();
  const view=render(<Provider store={local}><LogsPage /></Provider>);
  try {
    await waitFor(()=>assert(view.getByRole('option',{name:'algo_trader_backend'})));
    assert.equal(calls.length,1,'failed bootstrap must not automatically retry');
    fireEvent.change(view.getByLabelText(/^(Module|模块)$/),{target:{value:'algo_trader_backend'}});
    await waitFor(()=>assert.equal(local.getState().logs.status,'succeeded'));
    assert.equal(calls.length,2);
    assert.equal(local.getState().logs.filters.module,'algo_trader_backend');
  } finally {cleanup();globalThis.fetch=previous;}
});
