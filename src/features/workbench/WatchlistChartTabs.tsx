import {useEffect, useRef, useState} from 'react';
import {wt, useWorkbenchLocale} from '@i18n/workbench';
import {subscribeWebSocket} from '@services/websocketHub';
import {normalizeTickerPayload} from '@services/marketNormalization';
import type {MarketTickerSnapshot, WatchlistGroup} from '@features/dashboard/types';
import {useAuthenticatedScope} from '../../hooks/useAuthenticatedScope';
import styles from './WatchlistChartTabs.module.css';

function QuoteTab({symbol,selected,onSelect}:{symbol:string;selected:boolean;onSelect:()=>void}) {
  const {scopeKey,getToken}=useAuthenticatedScope();
  const ref=useRef<HTMLButtonElement>(null);
  const [visible,setVisible]=useState(typeof IntersectionObserver==='undefined');
  const [quote,setQuote]=useState<MarketTickerSnapshot|null>(null);
  useEffect(()=>{
    if(!ref.current||typeof IntersectionObserver==='undefined')return;
    const observer=new IntersectionObserver(([entry])=>setVisible(entry.isIntersecting),{root:ref.current.closest('[data-chart-watchlist]'),threshold:0.5});
    observer.observe(ref.current);return()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    setQuote(null);
    if(!visible||!scopeKey)return;
    let active=true;
    const socket=subscribeWebSocket({name:`desk-watch:${symbol}`,path:'/ws/events',tokenProvider:getToken,
      onOpen:()=>socket.send({action:'subscribe',topics:['market.price.latest'],symbol}),
      onMessage:raw=>{
        if(!active)return;
        try {
          const event=JSON.parse(raw);
          const snapshots=event.snapshot??event.payload?.snapshot??event.snapshots;
          const payload=Object.entries(snapshots??{}).find(([topic])=>topic.startsWith('market.price.latest'))?.[1]
            ??(String(event.event??event.topic??'').startsWith('market.price.latest')?event.payload??event.data:null);
          if(!payload)return;
          const next=normalizeTickerPayload(payload,symbol);
          if(next?.symbol.toUpperCase()===symbol.toUpperCase())setQuote(next);
        }catch{/* Ignore unrelated pushes; never fabricate a quote. */}
      }});
    return()=>{active=false;socket.dispose();};
  },[getToken,scopeKey,symbol,visible]);
  const change=quote?.changePercent;
  return <button ref={ref} type="button" role="tab" aria-selected={selected} onClick={onSelect} className={styles.tab}>
    <strong>{symbol}</strong><span data-tone={change==null?'unknown':change>0?'positive':change<0?'negative':'neutral'}>{change==null?'—':`${change>0?'+':''}${change.toFixed(2)}%`}</span>
  </button>;
}

export default function WatchlistChartTabs({groups,selectedSymbol,onSelect,onManage}:{groups:WatchlistGroup[];selectedSymbol:string;onSelect:(symbol:string)=>void;onManage:()=>void}){
  useWorkbenchLocale();
  const symbols=[...new Set(groups.slice().sort((a,b)=>a.sortOrder-b.sortOrder).flatMap(group=>group.items.slice().sort((a,b)=>a.sortOrder-b.sortOrder).map(item=>item.symbol)))];
  if(selectedSymbol&&!symbols.includes(selectedSymbol))symbols.push(selectedSymbol);
  return <div className={styles.bar}>
    <div data-chart-watchlist role="tablist" aria-label={wt('自选行情')} className={styles.tabs}>{symbols.map(symbol=><QuoteTab key={symbol} symbol={symbol} selected={symbol===selectedSymbol} onSelect={()=>onSelect(symbol)}/>)}</div>
    <button type="button" onClick={onManage} className={styles.manage} title={wt('管理自选列表')} aria-label={wt('管理自选列表')}>＋</button>
  </div>;
}
