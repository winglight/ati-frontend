import {lazy, Suspense} from 'react';
import {useAppSelector} from '@store/hooks';
const ScreenersPanel = lazy(() => import('@features/screeners/components/ScreenersPanel'));
export default function ScreenersPage() {
  const visible = useAppSelector(state => state.license.snapshot?.features?.screeners?.visible === true);
  return <section aria-label="Screener 工作区">{visible ? <Suspense fallback={<p role="status">正在加载 Screener…</p>}><ScreenersPanel /></Suspense> : <p role="status">当前环境尚未开放 Screener，请查看服务与授权状态。</p>}</section>;
}
