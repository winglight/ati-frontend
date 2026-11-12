import assert from 'node:assert/strict';
import {CopilotSessionMap} from './sessionMap';
const key='ati.copilot.synthetic-recovery-test';
const valid=(value:unknown):value is {requestId:string;sending:boolean}=>Boolean(value)&&typeof value==='object'&&typeof (value as {requestId?:unknown}).requestId==='string';
try{
 const pending=new CopilotSessionMap(key,valid);pending.set('owned-context',{requestId:'original-command',sending:true});
 const restored=new CopilotSessionMap(key,valid,value=>({...value,sending:false}));
 assert.deepEqual(restored.get('owned-context'),{requestId:'original-command',sending:false});
 assert.equal(restored.size,1,'Reload preserves identity but never claims the original network call is still running');
 restored.clear();assert.equal(sessionStorage.getItem(key),null);
 sessionStorage.setItem(key,JSON.stringify([['bad-context',{requestId:3}]]));assert.equal(new CopilotSessionMap(key,valid).size,0);
 sessionStorage.setItem(key,'invalid json');assert.equal(new CopilotSessionMap(key,valid).size,0);
}finally{sessionStorage.removeItem(key);}
