import {useMemo, useState} from 'react';
import {Link} from 'react-router-dom';
import {useTranslation} from '@i18n';
import type {SpecDeploymentSummary, SpecPackageSummary} from '@services/specApi';
import styles from '../SpecRuntimePage.module.css';
import layout from './StrategyManagementOverview.module.css';
import SpecStrategiesPanel from '@features/dashboard/components/SpecStrategiesPanel';

export type StrategyCategory = 'studio' | 'ordinary' | 'screener';
export function strategyCategory(item: SpecPackageSummary): StrategyCategory {
  return item.usage === 'SCREENER' ? 'screener'
    : item.sourceType.toLowerCase() === 'local_user' ? 'ordinary' : 'studio';
}

interface Props {
  packages: SpecPackageSummary[];
  deployments: SpecDeploymentSummary[];
  onDetails: (item: SpecPackageSummary, deployment?: SpecDeploymentSummary) => void;
  onGenerate: () => void;
  onImport: () => void;
  onBind: (item: SpecPackageSummary) => void;
}

export default function StrategyManagementOverview(props: Props) {
  const {i18n} = useTranslation();
  const en = (i18n.resolvedLanguage ?? i18n.language).startsWith('en');
  const l = (english: string, chinese: string) => en ? english : chinese;
  const [category, setCategory] = useState<'all' | StrategyCategory>('all');
  const [layer, setLayer] = useState<'definitions' | 'instances'>('definitions');
  const [query, setQuery] = useState('');
  const [typesOpen, setTypesOpen] = useState(false);
  const labels = {studio: l('Studio imported', 'Studio 导入'), ordinary: l('Local general', '本地普通'), screener: l('Screener dedicated', 'Screener 专用')};
  const matching = useMemo(() => props.packages.filter(item =>
    (category === 'all' || strategyCategory(item) === category)
    && `${item.name} ${item.description ?? ''}`.toLowerCase().includes(query.toLowerCase())), [props.packages, category, query]);
  const packageIds = new Set(matching.map(item => item.id));
  const instances = props.deployments.filter(item => packageIds.has(item.packageId));
  const engine = (item: SpecPackageSummary) => item.usage === 'SCREENER' ? l('Rules', '规则') : item.packageType === 'ML_STRATEGY_PACKAGE' ? 'ML'
    : item.packageType.includes('AGENT') ? 'Agent' : l('See engine details', '引擎信息见详情');
  const status = (value: string) => ({running: l('Running', '运行中'), stopped: l('Stopped', '已停止'),
    starting: l('Warming up', '预热中'), failed: l('Needs attention', '需处理'), draft: l('Draft', '草稿')})[value] ?? value;
  return <div className={layout.root}>
    <div className={layout.categories} role="tablist" aria-label={l('Strategy types', '策略类型')}>
      {(['all', 'studio', 'ordinary', 'screener'] as const).map(key => <button key={key} type="button" role="tab"
        aria-selected={category === key} className={`${styles.segmentedButton} ${category === key ? styles.segmentedButtonActive : ''}`}
        onClick={() => setCategory(key)}>{key === 'all' ? l('All', '全部') : labels[key]}
        <span className={layout.count}>{props.packages.filter(item => key === 'all' || strategyCategory(item) === key).length}</span>
      </button>)}
    </div>
    <div className={layout.toolbar}>
      <div className={layout.layers} role="tablist" aria-label={l('Strategy level', '策略层级')}>
        <button type="button" role="tab" aria-selected={layer === 'definitions'} onClick={() => setLayer('definitions')}
          className={`${styles.segmentedButton} ${layer === 'definitions' ? styles.segmentedButtonActive : ''}`}>{l('Strategy definitions', '策略定义')}</button>
        <button type="button" role="tab" aria-selected={layer === 'instances'} onClick={() => setLayer('instances')}
          className={`${styles.segmentedButton} ${layer === 'instances' ? styles.segmentedButtonActive : ''}`}>{l('Running instances', '运行实例')} <span className={layout.count}>{instances.length}</span></button>
      </div>
      <input className={`${styles.input} ${layout.search}`} type="search" aria-label={l('Search strategies', '搜索策略')}
        placeholder={l('Search strategy names and descriptions', '搜索策略名称与描述')} value={query} onChange={event => setQuery(event.target.value)}/>
    </div>
    <section className={layer === 'definitions' ? styles.panel : undefined}>
      <div className={layout.tableWrap}>
        {layer === 'definitions' ? <table className={styles.table}>
          <thead><tr><th>{l('Strategy / source', '策略 / 来源')}</th><th>{l('Type / engine', '交易类型 / 引擎')}</th><th>{l('Version / status', '版本 / 状态')}</th><th>{l('Actions', '操作')}</th></tr></thead>
          <tbody>{matching.map(item => <tr key={item.id}>
            <td><strong>{item.name}</strong><small className={`${layout.secondary} ${layout.description}`}>{item.description || l('No description', '未提供描述')}</small>
              <small className={layout.secondary}>{strategyCategory(item) === 'studio' ? 'ATI Strategy Studio' : l('Locally created', '本地创建')}</small></td>
            <td><span className={styles.statusPill}>{labels[strategyCategory(item)]}</span><small className={layout.secondary}>{engine(item)}</small>
              <small className={layout.secondary}>{item.usage === 'SCREENER' ? l('Dynamic candidates · combination backtest', '动态筛选候选 · 交易组合回测') : l('Declared instruments', '策略声明标的')}</small></td>
            <td><strong>{item.latestVersionLabel || (item.latestVersionNo ? `v${item.latestVersionNo}` : l('No version', '暂无版本'))}</strong>
              <small className={layout.secondary}>{status(item.lifecycleStatus)}</small>
              <small className={layout.secondary}>{props.deployments.filter(instance => instance.packageId === item.id).length} {l('instances', '个运行实例')}</small></td>
            <td><div className={styles.toolbar}>
              <button type="button" className={styles.linkButton} onClick={() => props.onDetails(item)}>{l('View rules', '查看规则')}</button>
              {item.usage === 'SCREENER' ? <><button type="button" className={styles.linkButton} onClick={() => props.onBind(item)}>{l('Bind Screener', '绑定 Screener')}</button>
                <Link className={styles.linkButton} to="/reports?tab=combinations">{l('Historical performance', '历史绩效')}</Link></>
                : <button type="button" className={styles.linkButton} onClick={() => props.onDetails(item)}>{l('Configure run', '配置运行')}</button>}
            </div></td>
          </tr>)}</tbody>
        </table> : <SpecStrategiesPanel table packageIds={matching.map(item => item.id)} onManage={() => setLayer('definitions')}/>}
      </div>
      {!(layer === 'definitions' ? matching.length : instances.length) && <div className={layout.empty}>
        <h2>{layer === 'instances' ? l('No running instances', '暂无运行实例') : l('No strategies in this category', '该分类下暂无策略')}</h2>
        <p>{layer === 'instances' ? l('Saving a strategy or a binding does not start trading. Review the configuration before enabling a run.', '保存策略或绑定不会启动交易。配置审核后，单独启用运行。')
          : category === 'studio' ? l('Import a published strategy from ATI Strategy Studio, retaining its version and evidence.', '从 ATI策略研究导入已发布策略，保留版本与研究证据。')
          : l('Describe your entry, exit and risk rules in Copilot to create a local strategy.', '通过 Copilot 描述入场、退出和风控规则，创建本地策略。')}</p>
        {layer === 'definitions' && <button type="button" className={styles.primaryButton} onClick={category === 'studio' ? props.onImport : props.onGenerate}>
          {category === 'studio' ? l('Import from Studio', '从 Studio 导入') : l('Generate with Copilot', '用 Copilot 生成')}</button>}
      </div>}
    </section>
    <div className={layout.toolbar}><span className={styles.sectionHint}>{l('Definitions, bindings and running instances have independent states.', '策略定义、绑定与运行实例分别管理，保存不代表启动。')}</span>
      <button type="button" className={styles.linkButton} aria-expanded={typesOpen} onClick={() => setTypesOpen(value => !value)}>{l('How the three strategy types differ', '三种策略的区别')}</button></div>
    {typesOpen && <section className={styles.panel}><table className={styles.table}><thead><tr><th>{l('Type', '类型')}</th><th>{l('Management', '管理操作')}</th><th>{l('Research / validation', '研究 / 验证')}</th></tr></thead><tbody>
      <tr><td>{labels.studio}</td><td>{l('Import versions, review evidence and manage instances', '导入版本、查看证据、管理运行实例')}</td><td>ATI Strategy Studio</td></tr>
      <tr><td>{labels.ordinary}</td><td>{l('Generate locally, configure instruments and run', '本地生成、配置标的与运行')}</td><td>{l('Supported local replay capabilities', '交易系统支持的本地回放')}</td></tr>
      <tr><td>{labels.screener}</td><td>{l('Bind screeners, manage selected instances and compare reports', '绑定筛选器、管理入选实例、比较报表')}</td><td>{l('Combination backtests in ATI Trading System', 'ATI交易系统的交易组合回测')}</td></tr>
    </tbody></table></section>}
    {category === 'screener' && <section className={`${styles.panel} ${layout.callout}`}><strong>{l('One Screener, multiple independent trading rules', '一个 Screener，多套独立交易规则')}</strong>
      <p>{l('Bindings have no count limit. Compare strategies against the same historical candidate evidence and manage automatic trading separately.', '绑定数量不限。使用相同历史筛选证据比较策略，自动交易分别管理。')}</p>
      <Link className={styles.secondaryButton} to="/reports?tab=combinations">{l('Open combination backtests', '打开交易组合回测')}</Link></section>}
  </div>;
}
