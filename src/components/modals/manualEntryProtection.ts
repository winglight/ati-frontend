export interface ManualEntryProtection {
  stopLossPrice: number;
  takeProfitPrice: number;
}

export type ProtectionReview =
  | {kind:'empty'}
  | {kind:'invalid'; reason:'paired'|'positive_price'|'unsupported'|'tick'|'side'}
  | {kind:'ready'; prices:ManualEntryProtection};

export function reviewManualEntryProtection(input:{
  stopLoss: string; takeProfit: string; side:'buy'|'sell'; secType:string;
  tickSize:number|null; entryPrice:number|null;
}):ProtectionReview {
  const {side,secType,tickSize,entryPrice}=input;
  const sl=input.stopLoss.trim(),tp=input.takeProfit.trim();
  if(!sl&&!tp)return {kind:'empty'};
  if(!['FUT','STK'].includes(secType))return {kind:'invalid',reason:'unsupported'};
  if(!sl||!tp)return {kind:'invalid',reason:'paired'};
  const parse=(raw:string)=>/^\d+(?:\.\d+)?$/.test(raw)?Number(raw):NaN;
  const stopLossPrice=parse(sl),takeProfitPrice=parse(tp);
  const prices={stopLossPrice,takeProfitPrice};
  if(Object.values(prices).some(price=>!Number.isFinite(price)||price<=0))
    return {kind:'invalid',reason:'positive_price'};
  if(tickSize!=null&&Number.isFinite(tickSize)&&tickSize>0&&Object.values(prices).some(
    price=>Math.abs(price-Math.round(price/tickSize)*tickSize)>1e-8
  ))return {kind:'invalid',reason:'tick'};
  const lower=side==='buy'?stopLossPrice:takeProfitPrice,upper=side==='buy'?takeProfitPrice:stopLossPrice;
  if(lower>=upper||(entryPrice!=null&&!(lower<entryPrice&&entryPrice<upper)))return {kind:'invalid',reason:'side'};
  return {kind:'ready',prices};
}
