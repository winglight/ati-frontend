import type {Root,RootContent,PhrasingContent} from 'mdast';

// Only display values with explicit financial meaning. Unlabelled decimals may
// be identifiers, versions or evidence; leave them alone rather than guessing.
const englishMetric='(?:price|close|open|high|low|bid|ask|EMA|SMA|RSI|ATR|MACD|VWAP|support|resistance|entry|stop(?:[ -]?loss)?|SL|TP\\d*|target|profit|loss)';
const chineseMetric='(?:价格|收盘价|开盘价|最高价|最低价|支撑|阻力|入场|止损|止盈|目标)';
const metric=`(?:${englishMetric}|${chineseMetric})`;
const modifiers='(?:is|was|at|of|to|above|below|around|near|towards?|has|recovered|risen|fallen|reached|the|fast|slow|latest|completed|current|为|在|约为|附近|达到|回升至|上升至|下降至|至|到)';
const financialPrefix=new RegExp(`(?:\\b${englishMetric}(?:\\s*\\(\\d+\\)|\\d+)?|${chineseMetric})(?:[\\s:：=,]*${modifiers})*[\\s:：=]*$`,'i');
const joinedChineseMetric=new RegExp(`${chineseMetric}(?:为|约为|在)?$`);
const financialHeading=new RegExp(`^(?:${metric}|buy|sell|long|short|买入|卖出|做多|做空)(?:\\s*(?:price|level|\\(\\d+\\)|\\d+|\\([^)]*\\)))?$`,'i');
const identifierPrefix=/(?:\b(?:id|identifier|order|execution|request|trace|version|build|ref|reference|hash|checksum|schema|timestamp|date|time|code)|编号|订单号|证据)\s*[:=#]?\s*$/i;
const numericCell=/^[\s$€£¥%+\-\d,.–—]+$/;
const protectedHeading=/\b(?:id|identifier|reference|ref|hash|checksum|version|schema|date|timestamp|time|code|url|source|evidence)\b|编号|证据/i;

function centsDisplay(value:string){
  const match=/^([+-]?)([\d,]+)(?:\.(\d+))?$/.exec(value)!;
  const [,sign,whole]=match,fraction=(match[3]||'').padEnd(3,'0');
  const cents=BigInt(whole.replace(/,/g,''))*100n+BigInt(fraction.slice(0,2))+(fraction[2]>='5'?1n:0n);
  let integer=(cents/100n).toString();
  if(whole.includes(','))integer=integer.replace(/\B(?=(\d{3})+(?!\d))/g,',');
  return (cents===0n?'':sign)+integer+'.'+(cents%100n).toString().padStart(2,'0');
}

export function roundDisplayNumbers(text:string,protectedValues:readonly string[]=[],financialValue=false,prefix=''){
  const full=prefix+text;
  let priorFinancialEnd=-1;
  return text.replace(/[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g,(value:string,offset:number)=>{
    const start=prefix.length+offset,end=start+value.length,before=full.slice(Math.max(0,start-160),start),after=full.slice(end);
    const joinedMetric=(value.includes('.')&&/\b(?:RSI|EMA|SMA|ATR)$/i.test(before))||joinedChineseMetric.test(before);
    if((/[\p{L}\p{N}_./:@#-]$/u.test(before)&&!joinedMetric)||/^[\p{L}\p{N}_/:@#-]/u.test(after)||/^[.,]\d/.test(after))return value;
    if(protectedValues.some(item=>item.includes(value))||identifierPrefix.test(before))return value;
    if(financialValue&&after.trim()==='.')return value; // A streamed table decimal is not complete yet.
    const range=priorFinancialEnd>=0&&/^\s*(?:–|—|-|to|and)\s*$/.test(full.slice(priorFinancialEnd,start));
    const currency=/[$€£¥]\s*$/.test(before),percent=/^\s*%/.test(after);
    if(!financialValue&&!financialPrefix.test(before)&&!joinedMetric&&!currency&&!percent&&!range)return value;
    priorFinancialEnd=end;
    return centsDisplay(value);
  });
}

type Inline=PhrasingContent|RootContent;
function textOf(node:Inline):string{
  if('value' in node&&typeof node.value==='string')return node.value;
  return 'children' in node?node.children.map(child=>textOf(child as Inline)).join(''):'';
}

export function remarkCopilotNumbers({protectedValues=[]}:{protectedValues?:readonly string[]}={}){
  const inline=(nodes:readonly Inline[],financialValue=false,state={raw:''})=>{
    for(const node of nodes){
      if(node.type==='text'){
        const original=node.value;
        node.value=roundDisplayNumbers(original,protectedValues,financialValue,state.raw);
        state.raw+=original;
      }else if(['strong','emphasis','delete'].includes(node.type)&&'children' in node){
        inline(node.children as Inline[],financialValue,state);
      }else{
        // Links, inline code, HTML and images are opaque, including their text.
        state.raw+=' [protected] ';
      }
    }
  };
  const walk=(nodes:readonly RootContent[])=>{
    for(const node of nodes){
      if(node.type==='paragraph'||node.type==='heading'){
        // Quoted/raw evidence has its own precision contract.
        if(!/^\s*(?:Evidence|Raw data|Source|证据|原始数据)\s*[:：]/i.test(textOf(node)))inline(node.children);
      }else if(node.type==='table'){
        const headers=node.children[0]?.children.map(cell=>textOf(cell).trim())||[];
        for(const row of node.children.slice(1)){
          const financialRow=financialHeading.test(textOf(row.children[0]).trim());
          row.children.forEach((cell,index)=>{
            if(protectedHeading.test(headers[index]||''))return;
            const financialValue=(financialRow||financialHeading.test(headers[index]||''))&&numericCell.test(textOf(cell));
            inline(cell.children,financialValue);
          });
        }
      }else if(node.type==='list'){
        for(const item of node.children)walk(item.children);
      }
      // Block quotes and code blocks preserve source/evidence verbatim.
    }
  };
  return (tree:Root)=>walk(tree.children);
}
