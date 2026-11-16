import {Children,createElement,useMemo,type CSSProperties,type ReactNode} from 'react';
import ReactMarkdown,{type Components} from 'react-markdown';
import remarkGfm from 'remark-gfm';
import styles from './CopilotPanel.module.css';

// Presentation only: never rewrite saved messages, fact values, code or URLs.
export function roundDisplayNumbers(text:string,protectedValues:readonly string[]=[]){
  return text.replace(/(?<![\p{L}\p{N}_./:@-])([+-]?)(\d{1,3}(?:,\d{3})+|\d+)\.(\d{3,})(?![\p{L}\p{N}_/:@-]|\.\d)/gu,(value,sign:string,whole:string,fraction:string,offset:number)=>{
    if(protectedValues.some(item=>item.includes(value))||/(?:\bid|\border|\bexecution|\brequest|\btrace|\bversion|\bbuild|\bref|编号|订单号)\s*[:=#]?\s*$/i.test(text.slice(Math.max(0,offset-32),offset)))return value;
    const cents=BigInt(whole.replace(/,/g,''))*100n+BigInt(fraction.slice(0,2))+(fraction[2]>='5'?1n:0n);
    let integer=(cents/100n).toString();
    if(whole.includes(','))integer=integer.replace(/\B(?=(\d{3})+(?!\d))/g,',');
    return (cents===0n?'':sign)+integer+'.'+(cents%100n).toString().padStart(2,'0');
  });
}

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
function decorate(children:ReactNode,protectedValues:readonly string[]){
  return Children.map(children,child=>{
    if(typeof child!=='string')return child;
    const text=roundDisplayNumbers(child,protectedValues),parts:ReactNode[]=[];
    const pattern=/\b(?:BUY|SELL|LONG|SHORT|SL|TP)\b(?:\s*[:：]?\s*[$€¥]?[+-]?\d[\d,]*(?:\.\d+)?)?|买入|卖出|做多|做空|止损|止盈/gi;
    let end=0;
    for(const match of text.matchAll(pattern)){
      parts.push(text.slice(end,match.index),<span key={match.index} data-tone={tone(match[0])}>{match[0]}</span>);
      end=match.index!+match[0].length;
    }
    parts.push(text.slice(end));return parts;
  });
}
function prose(tag:'p'|'li'|'em'|'del'|'h1'|'h2'|'h3'|'h4'|'h5'|'h6'|'th'|'td',protectedValues:readonly string[]){
  return function Prose({children,style}:{children?:ReactNode;style?:CSSProperties}){
    return createElement(tag,{style},decorate(children,protectedValues));
  };
}
function componentsFor(protectedValues:readonly string[]):Components{
  const p=(tag:Parameters<typeof prose>[0])=>prose(tag,protectedValues);
  return {
  p:p('p'),li:p('li'),em:p('em'),del:p('del'),h1:p('h1'),h2:p('h2'),h3:p('h3'),h4:p('h4'),h5:p('h5'),h6:p('h6'),th:p('th'),td:p('td'),
  strong:({children,node})=><strong data-tone={tone(textOf(node))}>{decorate(children,protectedValues)}</strong>,
  table:({children})=><div className={styles.tableScroll}><table>{children}</table></div>,
  tr:({children,node})=><tr data-tone={tone(textOf(node?.children.find(child=>child.type==='element'&&child.tagName==='td')))}>{children}</tr>,
  a:({children,href})=>href?<a href={href} target="_blank" rel="noopener noreferrer">{children}</a>:<span>{children}</span>,
  img:({alt})=><span>{alt}</span>,
  };
}
export default function CopilotMarkdown({children,protectedValues=[]}:{children:string;protectedValues?:readonly string[]}){
  // Callers rebuild fact arrays while composing or receiving stream events.
  // Equal contents must keep component types (and table scroll DOM) stable.
  const protectedKey=JSON.stringify(protectedValues);
  const components=useMemo(()=>componentsFor(JSON.parse(protectedKey) as string[]),[protectedKey]);
  return <div className={styles.markdown}><ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>{children}</ReactMarkdown></div>;
}
