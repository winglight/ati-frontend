import {Children,createElement,useMemo,type CSSProperties,type ReactNode} from 'react';
import ReactMarkdown,{type Components} from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type {PluggableList} from 'unified';
import {remarkCopilotNumbers} from './copilotDisplayNumbers';
import type {Root} from 'mdast';
import type {TradePlan} from './TradePlans';
import styles from './CopilotPanel.module.css';
export {roundDisplayNumbers} from './copilotDisplayNumbers';

// Presentation only: never rewrite saved messages, fact values, code or URLs.
export function identifierFactDisplays(facts:unknown):string[]{
  if(!Array.isArray(facts))return [];
  return facts.filter(fact=>fact&&fact.operation==='value'&&typeof fact.display==='string'&&Array.isArray(fact.sources)&&fact.sources.some((source:{pointer?:unknown})=>{
    if(typeof source?.pointer!=='string')return false;
    const key=source.pointer.split('/').pop()!.replace(/([a-z0-9])([A-Z])/g,'$1_$2').toLowerCase();
    return /^(?:id|ref|hash|version|timestamp|time|date|code|script|expression|command)$|_(?:id|ref|hash|version|timestamp|time|code|script)$/.test(key);
  })).map(fact=>fact.display);
}

function tone(text:string){
  if(/\b(?:SL|STOP[ -]?LOSS)\b|止损/i.test(text))return 'stop';
  if(/\b(?:TP|TAKE[ -]?PROFIT)\b|止盈/i.test(text))return 'target';
  if(/\b(?:SELL|SHORT)\b|卖出|做空/i.test(text))return 'sell';
  if(/\b(?:BUY|LONG)\b|买入|做多/i.test(text))return 'buy';
  return undefined;
}
function textOf(node:unknown):string{
  if(!node||typeof node!=='object')return '';
  const value=node as {value?:unknown;children?:unknown[]};
  return typeof value.value==='string'?value.value:(value.children||[]).map(textOf).join('');
}
function decorate(children:ReactNode){
  return Children.map(children,child=>{
    if(typeof child!=='string')return child;
    const text=child,parts:ReactNode[]=[];
    const pattern=/\b(?:BUY|SELL|LONG|SHORT|SL|TP)\b(?:\s*[:：]?\s*[$€¥]?[+-]?\d[\d,]*(?:\.\d+)?)?|买入|卖出|做多|做空|止损|止盈/gi;
    let end=0;
    for(const match of text.matchAll(pattern)){
      parts.push(text.slice(end,match.index),<span key={match.index} data-tone={tone(match[0])}>{match[0]}</span>);
      end=match.index!+match[0].length;
    }
    parts.push(text.slice(end));return parts;
  });
}
function prose(tag:'p'|'li'|'em'|'del'|'h1'|'h2'|'h3'|'h4'|'h5'|'h6'|'th'|'td'){
  return function Prose({children,style}:{children?:ReactNode;style?:CSSProperties}){
    return createElement(tag,{style},decorate(children));
  };
}
function componentsFor():Components{
  const p=(tag:Parameters<typeof prose>[0])=>prose(tag);
  return {
  p:p('p'),li:p('li'),em:p('em'),del:p('del'),h1:p('h1'),h2:p('h2'),h3:p('h3'),h4:p('h4'),h5:p('h5'),h6:p('h6'),th:p('th'),td:p('td'),
  strong:({children,node})=><strong data-tone={tone(textOf(node))}>{decorate(children)}</strong>,
  table:({children})=><div className={styles.tableScroll}><table>{children}</table></div>,
  tr:({children,node})=><tr data-tone={tone(textOf(node?.children.find(child=>child.type==='element'&&child.tagName==='td')))}>{children}</tr>,
  a:({children,href})=>href?<a href={href} target="_blank" rel="noopener noreferrer">{children}</a>:<span>{children}</span>,
  img:({alt})=><span>{alt}</span>,
  };
}
const components=componentsFor();
// A validated execution table already follows the prose. Remove only its exact
// Markdown counterpart; unrelated tables and unsupported plans stay readable.
function remarkPlanTable({plans,suppressTables}:{plans:TradePlan[];suppressTables:boolean}){
  return (tree:Root)=>{
    if(suppressTables){
      // An authoritative HOLD never presents prose tables as a plan. Preserve the narrative.
      tree.children=tree.children.filter(node=>node.type!=='table');
      return;
    }
    if(!plans.length)return;
    tree.children=tree.children.filter(node=>{
      if(node.type!=='table'||node.children.length!==plans.length+1)return true;
      const remaining=[...plans];
      for(const row of node.children.slice(1)){
        const text=row.children.map(textOf).join(' '),numbers=(text.match(/\d[\d,]*(?:\.\d+)?/g)||[]).map(value=>Number(value.replace(/,/g,'')));
        const index=remaining.findIndex(plan=>new RegExp(plan.side==='buy'?'\\b(?:BUY|LONG)\\b|买入|做多':'\\b(?:SELL|SHORT)\\b|卖出|做空','i').test(text)&&
          [plan.entryPrice,plan.stopLossPrice,...plan.takeProfitPrices].every(value=>numbers.some(n=>Math.abs(n-Number(value))<0.00501)));
        if(index<0)return true;
        remaining.splice(index,1);
      }
      return remaining.length!==0;
    });
  };
}
function safeUrl(url:string){
  return /^(?:https?:\/\/|mailto:)/i.test(url)&&![...url].some(character=>character.charCodeAt(0)<=32||character.charCodeAt(0)===127)?url:'';
}
export default function CopilotMarkdown({children,protectedValues=[],plans=[],suppressTables=false}:{children:string;protectedValues?:readonly string[];plans?:TradePlan[];suppressTables?:boolean}){
  // Callers rebuild fact arrays while composing or receiving stream events.
  // Equal contents must keep component types (and table scroll DOM) stable.
  const protectedKey=JSON.stringify(protectedValues);
  const plansKey=JSON.stringify(plans);
  const plugins=useMemo<PluggableList>(()=>[remarkGfm,[remarkPlanTable,{plans:JSON.parse(plansKey) as TradePlan[],suppressTables}],[remarkCopilotNumbers,{protectedValues:JSON.parse(protectedKey) as string[]}]], [protectedKey,plansKey,suppressTables]);
  return <div className={styles.markdown}><ReactMarkdown remarkPlugins={plugins} components={components} urlTransform={safeUrl} skipHtml>{children}</ReactMarkdown></div>;
}
