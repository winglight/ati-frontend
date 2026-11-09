import {wt, useWorkbenchLocale} from '@i18n/workbench';
import PageHeader from '../../pages/components/PageHeader';
import pageStyles from '../../pages/PageLayout.module.css';
import {lazy, Suspense} from 'react';
import {useAppSelector} from '@store/hooks';
const ScreenersPanel = lazy(() => import('@features/screeners/components/ScreenersPanel'));
export default function ScreenersPage() {
  useWorkbenchLocale();
  const visible = useAppSelector(state => state.license.snapshot?.features?.screeners?.visible === true);
  return <section className={pageStyles.page} aria-label={wt("Screener 工作区")}><PageHeader title="Screener" description={wt("发现机会、查看候选与运行状态。")}/>{visible ? <Suspense fallback={<p role="status">{wt("正在加载 Screener…")}</p>}><ScreenersPanel workspace/></Suspense> : <p role="status">{wt("当前环境尚未开放 Screener，请查看服务与授权状态。")}</p>}</section>;
}
