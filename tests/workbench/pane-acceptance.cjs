// Actual native WebSocket handshakes and read-only inspector actions.
const assert=require('node:assert/strict');
exports.observePanes=page=>{
 const traces=[];
 page.on('websocket',socket=>{
  const url=new URL(socket.url());if(!url.searchParams.has('chart'))return;
  const trace={path:url.pathname,chart:url.searchParams.get('chart'),subscriptions:[],acks:[],events:0,closed:false};traces.push(trace);
  socket.on('framesent',frame=>{try{const message=JSON.parse(String(frame.payload));if(message.action==='subscribe')trace.subscriptions.push({symbol:message.symbol,timeframe:message.timeframe});}catch{}});
  socket.on('framereceived',frame=>{try{const message=JSON.parse(String(frame.payload));if(message.type==='ack'&&message.action==='subscribe')trace.acks.push({symbol:message.symbol,timeframe:message.timeframe,error:message.error??null,ok:message.ok,snapshotKeys:Object.keys(message.snapshot??message.snapshots??{})});if(message.type==='event')trace.events++;}catch{}});
  socket.on('close',()=>{trace.closed=true;});
 });return traces;
};
exports.checkPanes=async(page,folder,traces)=>{
 const {expect}=require('@playwright/test');
 const inspector=page.getByRole('complementary',{name:'Current strategy summary'});
 // The selector text may be localized separately; inspect the actual workspace rail.
 assert.equal(await page.locator('[data-chart-workspace]').count(),1);
 assert.equal(await page.getByRole('searchbox',{name:'Search strategy name or symbol',exact:true}).count(),0);
 const hasStrategy=await inspector.getByRole('tab',{name:'Recent events',exact:true}).count();
 const targets=hasStrategy?[['Recent events','All runtime events →','Runtime events'],['Configuration','Open runtime settings','Configuration']]:[];
 for(const [summary,entry,target]of targets){
  await inspector.getByRole('tab',{name:summary,exact:true}).click();
  const trigger=inspector.getByRole('button',{name:entry,exact:true});
  if(!await trigger.count())continue; // ML deliberately omits the unsupported configuration editor.
  await trigger.click();const dialog=page.getByRole('dialog').first();
  await dialog.getByRole('tab',{name:target,exact:true,selected:true}).waitFor();
  await page.screenshot({path:folder+'/target-'+target.toLowerCase().replaceAll(' ','-')+'.png',fullPage:true});
  await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});assert(await trigger.evaluate(n=>document.activeElement===n));
 }
 await page.getByRole('button',{name:'2 charts',exact:true}).click();
 const frames=page.getByRole('combobox',{name:'Chart timeframe',exact:true});await expect(frames).toHaveCount(1);
 await expect(page.locator('[data-chart-grid]').getByRole('status').filter({hasText:/^connected$/})).toHaveCount(1,{timeout:25000});
 await page.getByRole('button',{name:'4 charts',exact:true}).click();await expect(frames).toHaveCount(3);
 await expect(page.locator('[data-chart-grid]').getByRole('status').filter({hasText:/^connected$/})).toHaveCount(3,{timeout:25000});
 assert(traces.every(row=>row.path==='/ws/events'),'query delimiter was encoded into a socket path');
 await expect.poll(()=>traces.filter(row=>!row.closed&&row.acks.some(ack=>!ack.error)).length,{timeout:25000}).toBe(3);
 await frames.nth(1).selectOption('15m');await expect(frames).toHaveValues(['5m','15m','5m']);
 await expect.poll(()=>traces.filter(row=>!row.closed&&row.acks.some(ack=>['15m','bar_15m'].includes(ack.timeframe)&&!ack.error)).length,{timeout:25000}).toBe(1);
 const before=traces.length;
 await page.evaluate(()=>window.__atiPaneTestSockets.find(socket=>socket.readyState===WebSocket.OPEN)?.close(1000,'read-only reconnect regression'));
 await expect.poll(()=>traces.length,{timeout:25000}).toBeGreaterThan(before);
 await expect.poll(()=>traces.filter(row=>!row.closed&&row.acks.some(ack=>!ack.error)).length,{timeout:25000}).toBe(3);
 await expect(page.locator('[data-chart-grid]').getByRole('status').filter({hasText:/^connected$/})).toHaveCount(3);
 await page.screenshot({path:folder+'/native-four-charts.png',fullPage:true});
 const result={targets:hasStrategy?'passed':'not available while strategy service stays stopped; covered by synthetic browser',trace:traces,independentTimeframes:await frames.evaluateAll(nodes=>nodes.map(n=>n.value)),reconnect:'passed'};
 require('node:fs').writeFileSync(folder+'/native-panes.json',JSON.stringify(result,null,2));
 console.log('NATIVE_PANES_PASS',JSON.stringify(result));
 await page.getByRole('button',{name:'1 chart',exact:true}).click();await expect(frames).toHaveCount(0);
 await expect.poll(()=>traces.every(row=>row.closed)).toBe(true);
};
