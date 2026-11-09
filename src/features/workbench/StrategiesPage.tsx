import {wt, useWorkbenchLocale} from '@i18n/workbench';
import SpecStrategiesPanel from '@features/dashboard/components/SpecStrategiesPanel';
import PageHeader from '@pages/components/PageHeader';
import layout from '@pages/PageLayout.module.css';
export default function StrategiesPage() {
  useWorkbenchLocale(); return <section className={layout.page} aria-label={wt("策略工作区")}><PageHeader title={wt("策略管理")} description={wt("查看执行状态、当前决定与需要处理的问题。")}/><SpecStrategiesPanel table /></section>; }
