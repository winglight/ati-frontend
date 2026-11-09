import assert from 'node:assert/strict';
import {act, cleanup, render} from '@testing-library/react';
import i18n from '@i18n';
import {wt} from '@i18n/workbench';
import en from '../../i18n/locales/workbench.en.json';
import zh from '../../i18n/locales/workbench.zh.json';
import StrategyInspector from './StrategyInspector';
import PositionDetailModal from '../../components/modals/PositionDetailModal';
import PageHeader from '../../pages/components/PageHeader';
const previous=i18n.language;
try {
  assert.deepEqual(Object.keys(en).sort(),Object.keys(zh).sort(),'Every workbench label has both languages');
  for(const [key,value] of Object.entries(en)) assert(!/[\u3400-\u9fff]/u.test(value),`English copy contains Chinese: ${key}`);
  await i18n.changeLanguage('en');
  assert.equal(wt('确认停止 {{count}} 个部署',{count:3}),'Confirm stop · 3 deployments');
  const view=render(<><PageHeader title="Locale check"/><StrategyInspector strategy={null} positions={[]} orders={[]} onOpenDetail={()=>undefined}/><PositionDetailModal position={{id:'synthetic-position',symbol:'TEST',direction:'long',quantity:1,avgPrice:10,markPrice:11,pnl:1}} symbols={[]} target={null} atr={null} onClose={()=>undefined} actions={<span/>}/></>);
  assert(view.getByRole('complementary',{name:'Current strategy summary'}));
  assert(view.getByRole('dialog',{name:'TEST · Position details'}));
  assert(view.getByText('Trading workspace',{exact:false}));
  assert(!/[\u3400-\u9fff]/u.test(document.body.textContent??''),'English page and portaled position controls stay in English');
  await act(async()=>{await i18n.changeLanguage('zh');});
  assert(view.getByRole('dialog',{name:'TEST · 持仓详情'}));
  assert(view.getByRole('complementary',{name:'当前策略摘要'}),'Open pages react immediately to a language change');
  assert(view.getByText('从左侧选择策略，查看当前状态、待处理问题与执行上下文。'));
  await act(async()=>{await i18n.changeLanguage('en');});
  assert(!/[\u3400-\u9fff]/u.test(view.container.textContent??''),'Switching back removes Chinese labels without a reload');
} finally {cleanup();await i18n.changeLanguage(previous);}
console.log('Workbench labels, interpolation and live language changes pass in English and Chinese');
