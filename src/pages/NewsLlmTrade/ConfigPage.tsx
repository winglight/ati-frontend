import { useCallback, useEffect, useMemo, useState } from 'react';
import PageHeader from '../components/PageHeader';
import layoutStyles from '../PageLayout.module.css';
import NewsLlmTradeNav from './NewsLlmTradeNav';
import styles from './NewsLlmTrade.module.css';
import {
  fetchNewsLlmConfig,
  saveNewsLlmConfig,
  testNewsLlmPrompt,
  type NewsLlmConfig,
  type NewsLlmPromptTemplate
} from '@services/newsLlmTrade';
import {
  fetchLlmConfig,
  fetchLlmTemplates,
  saveLlmConfig,
  saveLlmTemplates,
  type LlmPromptTemplate,
  type LlmProviderConfig
} from '@services/llmApi';
import { useAppSelector } from '@store/hooks';
import { formatNewsTimestamp } from '@utils/newsTime';
import i18n, { useTranslation } from '@i18n';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

const EMPTY_CONFIG: NewsLlmConfig = {
  symbols: [],
  llm: {
    url: '',
    token: '',
    model: '',
    timeoutSeconds: 30
  },
  prompts: [],
  activePromptId: null,
  marketData: null,
  positionData: null
};

const createPromptTemplate = (): NewsLlmPromptTemplate => {
  const suffix = Math.random().toString(16).slice(2, 8);
  return {
    id: `prompt-${Date.now()}-${suffix}`,
    name: l('New Template', '新模板'),
    template: l('Generate a trading signal from the news content as JSON: {symbol, action, confidence}.', '请根据新闻内容输出交易信号，格式为 JSON：{symbol, action, confidence}。'),
    updatedAt: new Date().toISOString()
  };
};

const NEWS_LLM_MODULE = 'news_llm_trade';

const formatJson = (value: Record<string, unknown> | null): string => {
  if (!value) {
    return '';
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return '';
  }
};

const parseJsonInput = (value: string, label: string): Record<string, unknown> | null => {
  if (!value.trim()) {
    return null;
  }
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    throw new Error(l(`${label} contains invalid JSON. Check it before saving.`, `${label} JSON 格式错误，请检查后再保存。`));
  }
};

function NewsLlmTradeConfigPage() {
  useTranslation();
  const token = useAppSelector((state) => state.auth.token);
  const [config, setConfig] = useState<NewsLlmConfig>(EMPTY_CONFIG);
  const [marketDataInput, setMarketDataInput] = useState('');
  const [positionDataInput, setPositionDataInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [testSample, setTestSample] = useState(() => l('Use NVDA as an example and summarize today\'s news.', '以 NVDA 为例，输出今日新闻解读。'));
  const [testStatus, setTestStatus] = useState<string | null>(null);

  const activePrompt = useMemo(
    () => config.prompts.find((prompt) => prompt.id === config.activePromptId) ?? null,
    [config.prompts, config.activePromptId]
  );

  const refreshConfig = useCallback(async () => {
    if (!token) {
      setError(l('You are not signed in, so configuration cannot be loaded.', '当前尚未登录，无法读取配置。'));
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [configResponse, llmConfigResponse, llmTemplatesResponse] = await Promise.all([
        fetchNewsLlmConfig(token),
        fetchLlmConfig(token),
        fetchLlmTemplates(token)
      ]);
      const baseConfig = configResponse.config ?? EMPTY_CONFIG;
      const llmConfig = llmConfigResponse.config ?? {
        url: '',
        token: '',
        model: '',
        timeout_seconds: 30,
        is_new_session: true
      };
      const templates = (llmTemplatesResponse.templates ?? [])
        .filter((template) => template.module === NEWS_LLM_MODULE)
        .map<NewsLlmPromptTemplate>((template) => ({
          id: template.id,
          name: template.name,
          template: template.template,
          updatedAt: template.updated_at ?? null
        }));
      const activePromptId =
        baseConfig.activePromptId && templates.some((item) => item.id === baseConfig.activePromptId)
          ? baseConfig.activePromptId
          : templates[0]?.id ?? null;
      setConfig({
        ...baseConfig,
        llm: {
          url: llmConfig.url,
          token: llmConfig.token,
          model: llmConfig.model,
          timeoutSeconds: llmConfig.timeout_seconds
        },
        prompts: templates,
        activePromptId
      });
      setMarketDataInput(formatJson(baseConfig.marketData ?? null));
      setPositionDataInput(formatJson(baseConfig.positionData ?? null));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Failed to load configuration', '读取配置失败'));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void refreshConfig();
  }, [refreshConfig]);

  const updateSymbol = (index: number, updates: Partial<NewsLlmConfig['symbols'][number]>) => {
    setConfig((prev) => {
      const next = [...prev.symbols];
      next[index] = { ...next[index], ...updates };
      return { ...prev, symbols: next };
    });
  };

  const addSymbol = () => {
    setConfig((prev) => ({
      ...prev,
      symbols: [...prev.symbols, { symbol: '', intervalSeconds: 900, enabled: true }]
    }));
  };

  const removeSymbol = (index: number) => {
    setConfig((prev) => ({
      ...prev,
      symbols: prev.symbols.filter((_, idx) => idx !== index)
    }));
  };

  const updatePrompt = (index: number, updates: Partial<NewsLlmPromptTemplate>) => {
    setConfig((prev) => {
      const next = [...prev.prompts];
      next[index] = { ...next[index], ...updates, updatedAt: new Date().toISOString() };
      return { ...prev, prompts: next };
    });
  };

  const addPrompt = () => {
    const nextPrompt = createPromptTemplate();
    setConfig((prev) => ({
      ...prev,
      prompts: [...prev.prompts, nextPrompt],
      activePromptId: prev.activePromptId ?? nextPrompt.id
    }));
  };

  const removePrompt = (index: number) => {
    setConfig((prev) => {
      const next = prev.prompts.filter((_, idx) => idx !== index);
      const removed = prev.prompts[index];
      const nextActive = prev.activePromptId === removed?.id ? next[0]?.id ?? null : prev.activePromptId;
      return { ...prev, prompts: next, activePromptId: nextActive };
    });
  };

  const handleSave = async () => {
    if (!token) {
      setError(l('You are not signed in, so configuration cannot be saved.', '当前尚未登录，无法保存配置。'));
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      const marketData = parseJsonInput(marketDataInput, l('Market Data', '市场数据'));
      const positionData = parseJsonInput(positionDataInput, l('Position Data', '持仓数据'));
      const llmConfig: LlmProviderConfig = {
        url: config.llm.url,
        token: config.llm.token,
        model: config.llm.model,
        timeout_seconds: config.llm.timeoutSeconds,
        is_new_session: true
      };
      const templates = config.prompts.map<LlmPromptTemplate>((prompt) => ({
        id: prompt.id,
        module: NEWS_LLM_MODULE,
        name: prompt.name,
        template: prompt.template,
        description: null,
        output_schema_hint: null,
        enabled: true,
        updated_at: prompt.updatedAt ?? null
      }));
      const currentTemplates = await fetchLlmTemplates(token);
      const preserved = (currentTemplates.templates ?? []).filter(
        (template) => template.module !== NEWS_LLM_MODULE
      );
      const mergedTemplates = [...preserved, ...templates];
      const [configResponse, templateResponse] = await Promise.all([
        saveLlmConfig(token, llmConfig),
        saveLlmTemplates(token, mergedTemplates)
      ]);
      await saveNewsLlmConfig(token, {
          ...config,
          prompts: [],
          llm: {
            url: '',
            token: '',
            model: '',
            timeoutSeconds: config.llm.timeoutSeconds
          },
          marketData,
          positionData
        });
      const updatedTemplates = (templateResponse.templates ?? [])
        .filter((template) => template.module === NEWS_LLM_MODULE)
        .map<NewsLlmPromptTemplate>((template) => ({
          id: template.id,
          name: template.name,
          template: template.template,
          updatedAt: template.updated_at ?? null
        }));
      setConfig((prev) => ({
        ...prev,
        llm: {
          url: configResponse.config.url,
          token: configResponse.config.token,
          model: configResponse.config.model,
          timeoutSeconds: configResponse.config.timeout_seconds
        },
        prompts: updatedTemplates
      }));
      setSuccess(l('Configuration saved through the main API and synchronized to the news service.', '配置已通过主程序接口保存并同步到新闻服务。'));
    } catch (err) {
      setError(err instanceof Error ? err.message : l('Save failed', '保存失败'));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    if (!token) {
      setTestStatus(l('You are not signed in, so the test cannot run.', '当前尚未登录，无法执行测试。'));
      return;
    }
    setTestStatus(l('Calling the LLM service for testing…', '正在调用 LLM 服务进行测试…'));
    try {
      const result = await testNewsLlmPrompt(token, {
        promptId: config.activePromptId,
        sample: testSample
      });
      setTestStatus(result.ok ? l(`Test succeeded: ${result.message}`, `测试成功：${result.message}`) : l(`Test failed: ${result.message}`, `测试失败：${result.message}`));
    } catch (err) {
      setTestStatus(err instanceof Error ? err.message : l('Test failed', '测试失败'));
    }
  };

  return (
    <div className={layoutStyles.page}>
      <PageHeader
        title="News LLM Trade"
        description={l('Manage news LLM trading configuration and prompt templates through the main API.', '通过主程序接口维护新闻 LLM 交易配置与 prompt 模板。')}
        actions={[
          {
            label: loading ? l('Refreshing…', '刷新中…') : l('Refresh Configuration', '刷新配置'),
            variant: 'outline',
            onClick: refreshConfig,
            disabled: loading
          }
        ]}
      />
      <div className={styles.pageContent}>
        <NewsLlmTradeNav />

        <section className={styles.panel}>
          <div className={styles.sectionHeader}>
            <div>
              <h2 className={styles.sectionTitle}>{l('Subscribed Symbols and Fetch Frequency', '订阅标的与抓取频率')}</h2>
              <div className={styles.sectionHint}>{l('Control news subscription symbols and fetch intervals in seconds.', '控制新闻订阅 symbol 与抓取间隔（秒）。')}</div>
            </div>
            <button type="button" className={styles.secondaryButton} onClick={addSymbol}>
              {l('Add Symbol', '新增标的')}
            </button>
          </div>
          {config.symbols.length === 0 ? (
            <div className={styles.sectionHint}>{l('No subscribed symbols. Click “Add Symbol” to add one.', '暂无订阅标的，请点击“新增标的”添加。')}</div>
          ) : (
            <div className={styles.cardGrid}>
              {config.symbols.map((item, index) => (
                <div key={index} className={styles.card}>
                  <div className={styles.field}>
                    <label className={styles.label}>Symbol</label>
                    <input
                      className={styles.input}
                      value={item.symbol}
                      onChange={(event) => updateSymbol(index, { symbol: event.target.value })}
                      placeholder="AAPL / NVDA"
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>{l('Fetch Interval (seconds)', '抓取间隔（秒）')}</label>
                    <input
                      type="number"
                      className={styles.input}
                      value={item.intervalSeconds}
                      onChange={(event) => updateSymbol(index, { intervalSeconds: Number(event.target.value) })}
                    />
                  </div>
                  <div className={styles.symbolRow}>
                    <label className={styles.symbolToggle}>
                      <input
                        type="checkbox"
                        checked={item.enabled}
                        onChange={(event) => updateSymbol(index, { enabled: event.target.checked })}
                      />
                      {l('Enable Subscription', '启用订阅')}
                    </label>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => removeSymbol(index)}
                    >
                      {l('Remove', '移除')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className={styles.panel}>
          <div className={styles.sectionHeader}>
            <div>
              <h2 className={styles.sectionTitle}>{l('LLM Service Configuration', 'LLM 服务配置')}</h2>
              <div className={styles.sectionHint}>{l('Configure endpoint, token, and model parameters.', '配置调用地址、Token 与模型参数。')}</div>
            </div>
          </div>
          <div className={styles.formGrid}>
            <div className={styles.field}>
              <label className={styles.label}>LLM URL</label>
              <input
                className={styles.input}
                value={config.llm.url}
                onChange={(event) => setConfig((prev) => ({ ...prev, llm: { ...prev.llm, url: event.target.value } }))}
                placeholder="https://api.openai.com/v1/chat/completions"
              />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>{l('Access Token', '访问 Token')}</label>
              <input
                className={styles.input}
                value={config.llm.token}
                onChange={(event) => setConfig((prev) => ({ ...prev, llm: { ...prev.llm, token: event.target.value } }))}
                placeholder="sk-..."
              />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>{l('Model Name', '模型名称')}</label>
              <input
                className={styles.input}
                value={config.llm.model}
                onChange={(event) => setConfig((prev) => ({ ...prev, llm: { ...prev.llm, model: event.target.value } }))}
                placeholder="gpt-4o-mini"
              />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>{l('Timeout (seconds)', '超时（秒）')}</label>
              <input
                type="number"
                className={styles.input}
                value={config.llm.timeoutSeconds}
                onChange={(event) =>
                  setConfig((prev) => ({
                    ...prev,
                    llm: { ...prev.llm, timeoutSeconds: Number(event.target.value) }
                  }))
                }
              />
            </div>
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.sectionHeader}>
            <div>
              <h2 className={styles.sectionTitle}>{l('Prompt Template Management', 'Prompt 模板管理')}</h2>
              <div className={styles.sectionHint}>{l('Maintain template content and choose the active template.', '维护模板内容并指定当前使用模板。')}</div>
            </div>
            <button type="button" className={styles.secondaryButton} onClick={addPrompt}>
              {l('Add Template', '新增模板')}
            </button>
          </div>
          {config.prompts.length === 0 ? (
            <div className={styles.sectionHint}>{l('No templates. Click “Add Template” to create one.', '暂无模板，请点击“新增模板”创建。')}</div>
          ) : (
            <div className={styles.cardGrid}>
              {config.prompts.map((prompt, index) => (
                <div key={prompt.id} className={styles.card}>
                  <div className={styles.field}>
                    <label className={styles.label}>{l('Template Name', '模板名称')}</label>
                    <input
                      className={styles.input}
                      value={prompt.name}
                      onChange={(event) => updatePrompt(index, { name: event.target.value })}
                    />
                  </div>
                  <div className={styles.field}>
                    <label className={styles.label}>{l('Template Content', '模板内容')}</label>
                    <textarea
                      className={styles.textarea}
                      value={prompt.template}
                      onChange={(event) => updatePrompt(index, { template: event.target.value })}
                    />
                  </div>
                  <div className={styles.sectionHint}>{l('Updated At:', '更新时间：')}{formatNewsTimestamp(prompt.updatedAt)}</div>
                  <div className={styles.buttonRow}>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      onClick={() => setConfig((prev) => ({ ...prev, activePromptId: prompt.id }))}
                    >
                      {config.activePromptId === prompt.id ? l('Current Template', '当前模板') : l('Set Active', '设为当前')}
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => removePrompt(index)}
                    >
                      {l('Delete', '删除')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className={styles.field}>
            <label className={styles.label}>{l('Active Template Preview', '当前模板预览')}</label>
            <pre className={styles.codeBlock}>{activePrompt?.template ?? l('No template selected', '未选择模板')}</pre>
          </div>
          <div className={styles.field}>
            <label className={styles.label}>{l('Test Input', '测试输入')}</label>
            <textarea
              className={styles.textarea}
              value={testSample}
              onChange={(event) => setTestSample(event.target.value)}
            />
          </div>
          <div className={styles.buttonRow}>
            <button type="button" className={styles.secondaryButton} onClick={handleTest}>
              {l('Run Test', '发送测试')}
            </button>
            {testStatus ? <span className={styles.sectionHint}>{testStatus}</span> : null}
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.sectionHeader}>
            <div>
              <h2 className={styles.sectionTitle}>{l('Market and Position Data', '市场数据与持仓数据')}</h2>
              <div className={styles.sectionHint}>{l('Load and save JSON configuration through the main API.', '通过主程序接口读取与保存 JSON 配置。')}</div>
            </div>
          </div>
          <div className={styles.formGrid}>
            <div className={styles.field}>
              <label className={styles.label}>{l('Market Data JSON', '市场数据 JSON')}</label>
              <textarea
                className={styles.textarea}
                value={marketDataInput}
                onChange={(event) => setMarketDataInput(event.target.value)}
                placeholder='{ "symbols": ["AAPL", "NVDA"], "source": "news" }'
              />
            </div>
            <div className={styles.field}>
              <label className={styles.label}>{l('Position Data JSON', '持仓数据 JSON')}</label>
              <textarea
                className={styles.textarea}
                value={positionDataInput}
                onChange={(event) => setPositionDataInput(event.target.value)}
                placeholder='{ "positions": [{ "symbol": "AAPL", "qty": 10 }] }'
              />
            </div>
          </div>
        </section>

        <section className={styles.panel}>
          <div className={styles.sectionHeader}>
            <div>
              <h2 className={styles.sectionTitle}>{l('Save Configuration', '保存配置')}</h2>
              <div className={styles.sectionHint}>{l('Saving synchronizes the configuration to the news service through the main API.', '保存后将通过主程序接口同步到新闻服务。')}</div>
            </div>
          </div>
          <div className={styles.buttonRow}>
            <button type="button" className={styles.primaryButton} onClick={handleSave} disabled={saving}>
              {saving ? l('Saving…', '保存中…') : l('Save Configuration', '保存配置')}
            </button>
            <button type="button" className={styles.secondaryButton} onClick={refreshConfig} disabled={loading}>
              {l('Reload', '重新加载')}
            </button>
          </div>
          {success ? <div className={`${styles.statusMessage} ${styles.statusSuccess}`}>{success}</div> : null}
          {error ? <div className={`${styles.statusMessage} ${styles.statusError}`}>{error}</div> : null}
        </section>
      </div>
    </div>
  );
}

export default NewsLlmTradeConfigPage;
