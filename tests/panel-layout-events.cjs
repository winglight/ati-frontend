const assert=require('node:assert/strict'),path=require('node:path'),Module=require('node:module');
const {JSDOM}=require('jsdom'),esbuild=require('esbuild');
const dom=new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>',{url:'https://local.invalid'});
Object.assign(global,{window:dom.window,document:dom.window.document,HTMLElement:dom.window.HTMLElement,IS_REACT_ACT_ENVIRONMENT:true});
window.innerWidth=1400;window.innerHeight=900;
const React=require('react'),{createRoot}=require('react-dom/client'),{act}=React.act?React:require('react-dom/test-utils');
(async()=>{
 const root=path.resolve(__dirname,'..');
 const build=await esbuild.build({stdin:{contents:`export {default as Handle} from './src/features/workbench/PanelResizeHandle';export {default as Dock} from './src/features/copilot/CopilotDock';`,resolveDir:root},bundle:true,platform:'node',format:'cjs',jsx:'automatic',write:false,external:['react','react/jsx-runtime'],plugins:[{name:'host',setup(b){b.onResolve({filter:/^@features\//},a=>({path:path.join(root,'src/features',a.path.slice(10)+'.tsx')}));b.onResolve({filter:/^@i18n$/},a=>({path:a.path,namespace:'host'}));b.onLoad({filter:/.*/,namespace:'host'},()=>({contents:'export const useTranslation=()=>({t:x=>x});',loader:'js'}));}}]});
 const m=new Module(path.join(root,'host.cjs'));m.filename=path.join(root,'host.cjs');m.paths=module.paths;m._compile(build.outputFiles[0].text,m.filename);const {Handle,Dock}=m.exports;
 let value=266;const app=createRoot(document.getElementById('app'));
 function Test(){const [v,set]=React.useState(266);value=v;return React.createElement(Handle,{axis:'x',label:'width',value:v,min:200,max:480,onChange:set});}
 await act(async()=>app.render(React.createElement(Test)));
 const sep=document.querySelector('[role=separator]');let captured=null;sep.setPointerCapture=id=>captured=id;sep.hasPointerCapture=id=>id===captured;sep.releasePointerCapture=()=>captured=null;
 const pointer=(type,x,id=1)=>{const e=new window.Event(type,{bubbles:true});Object.assign(e,{button:0,pointerId:id,clientX:x,clientY:0});sep.dispatchEvent(e);};
 await act(async()=>{pointer('pointerdown',100);pointer('pointermove',180);});assert.equal(value,346);
 await act(async()=>pointer('pointermove',999));assert.equal(value,480);
 await act(async()=>pointer('pointercancel',999));assert.equal(value,266);
 await act(async()=>sep.dispatchEvent(new window.KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true})));assert.equal(value,276);
 await act(async()=>sep.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Home',bubbles:true})));assert.equal(value,200);
 // Independent event checks: non-owner pointer, Escape rollback, completed drag.
 await act(async()=>{pointer('pointerdown',100);pointer('pointermove',160,99);});assert.equal(value,200);
 await act(async()=>pointer('pointermove',160));assert.equal(value,260);
 await act(async()=>sep.dispatchEvent(new window.KeyboardEvent('keydown',{key:'Escape',bubbles:true})));assert.equal(value,200);assert.equal(captured,null);
 await act(async()=>{pointer('pointerdown',100);pointer('pointermove',120);pointer('pointerup',120);pointer('pointermove',150);});assert.equal(value,220);
 await act(async()=>app.render(React.createElement(Dock,{id:'copilot',open:true,onClose:()=>{}},React.createElement('input',{defaultValue:'draft'}))));
 let input=document.querySelector('input');input.value='unsent draft';
 await act(async()=>document.querySelector('[aria-label^="Minimize"]').click());assert.equal(document.querySelector('.ati-copilot-content').hidden,true);assert.equal(document.getElementById('app').style.getPropertyValue('--ati-copilot-width'),'42px');
 await act(async()=>document.querySelector('[aria-label^="Restore"]').click());assert.equal(document.querySelector('input'),input);assert.equal(input.value,'unsent draft');assert.equal(document.querySelector('.ati-copilot-content').hidden,false);
 await act(async()=>app.unmount());assert.equal(document.getElementById('app').style.getPropertyValue('--ati-copilot-width'),'');
 console.log('PASS drag bounds/cancel, keyboard bounds, icon minimize/restore retains draft, unmount cleanup');
})().catch(e=>{console.error(e);process.exitCode=1;});
