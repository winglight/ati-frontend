import assert from 'node:assert/strict';
import {mergeNativeEvents,nativePresentation} from './nativeAgent';
import type {PushEvent} from './api';
const event=(sequence:number,method:string,params:Record<string,unknown>,extra={})=>({sequence,payload:{method,params,...extra}} as PushEvent);
const rows=mergeNativeEvents([], [
 event(1,'turn/started',{turn:{id:'native-turn'}}),
 event(2,'item/started',{item:{id:'native-reasoning',type:'reasoning',text:'hidden thoughts'}}),
 event(3,'item/agentMessage/delta',{itemId:'native-message',delta:'Hello '}),
 event(4,'item/agentMessage/delta',{itemId:'native-message',delta:'world'}),
 event(5,'item/completed',{item:{id:'native-message',type:'agentMessage',text:'Hello world'}}),
 event(6,'item/commandExecution/requestApproval',{threadId:'native-thread'},{id:12,atiRequestToken:'native-token'}),
 event(7,'serverRequest/resolved',{requestId:12}),
 event(8,'turn/completed',{turn:{id:'native-turn'}})
]);
assert.equal(rows.length,7);assert(!JSON.stringify(rows).includes('hidden thoughts'));
const result=nativePresentation(rows);
assert.deepEqual(result.messages,[['native-message',{role:'assistant',text:'Hello world'}]]);
assert.deepEqual(result.pending,[]);assert.equal(result.activeTurn,null);
assert.deepEqual(mergeNativeEvents(rows,rows),rows,'Durable replay is deduplicated using server event sequence');

const timed=mergeNativeEvents([], [
 {...event(1,'item/completed',{item:{id:'user',type:'userMessage',content:[{type:'text',text:'Question'}]}}),createdAt:1000},
 {...event(2,'item/agentMessage/delta',{itemId:'reply',delta:'First'}),createdAt:1001},
 {...event(3,'item/agentMessage/delta',{itemId:'reply',delta:' second'}),createdAt:1005},
 {...event(4,'item/completed',{item:{id:'reply',type:'agentMessage',text:'First second'}}),createdAt:1008},
]);
const presented=nativePresentation(timed);
assert.deepEqual(presented.messages,[['user',{role:'user',text:'Question',createdAt:1000}],['reply',{role:'assistant',text:'First second',createdAt:1001}]]);
assert.deepEqual(nativePresentation(mergeNativeEvents(timed,timed)).messages,presented.messages,'replay and completion never replace first stored message time');
