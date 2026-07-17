import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import clsx from 'clsx';
import Modal from '@components/modals/Modal';
import styles from './PnLCalendarPage.module.css';
import type { TradeLogPayload, TradeLogRecord, TradeLogType } from '@services/tradeLogsApi';
import { useTranslation } from '@i18n';

interface LogDefaults {
  date: string;
  tradesCount: number;
  overallFeeling: string;
  associatedTrades: string[];
}

interface WeeklyDefaults {
  associatedTrades: string[];
  metrics: {
    weeklyTotalTrades: number | null;
    weeklyPnlResult: number | null;
    weeklyMaxWin: number | null;
    weeklyMaxLoss: number | null;
    weeklyWinRate: number | null;
    followsDailyLimit: boolean | null;
  };
}

interface LogModalProps {
  open: boolean;
  mode: 'create' | 'view' | 'edit';
  log: TradeLogRecord | null;
  date: string | null;
  dailyDefaults: LogDefaults;
  weeklyDefaults: WeeklyDefaults;
  onClose: () => void;
  onSave: (payload: TradeLogPayload, logId?: number) => void;
  onEdit: () => void;
  onGenerateAi: (payload: { type: TradeLogType; date: string; current: TradeLogPayload; logId?: number }) => void;
  aiCreditEstimate?: number | null;
  aiGenerating?: boolean;
  saving?: boolean;
  aiMessage?: string | null;
  aiMessageLevel?: 'info' | 'error' | 'success';
}

interface LogFormState {
  date: string;
  type: TradeLogType;
  tradesCount: string;
  overallFeeling: string;
  factRecord: string;
  learningPoints: string;
  improvementDirection: string;
  selfAffirmation: string;
  associatedTrades: string;
  weeklyTotalTrades: string;
  weeklyPnlResult: string;
  weeklyMaxWin: string;
  weeklyMaxLoss: string;
  weeklyWinRate: string;
  followsDailyLimit: boolean | null;
  successPlannedTrades: string;
  mistakeViolatedPlans: string;
  mistakeEmotionalFactors: string;
  nextGoodHabit: string;
  nextMistakeToAvoid: string;
  nextSpecificActions: string;
  weeklyAffirmation: string;
  systemStrategyImprovement: string;
  llmLogId: string;
}

const formatAssociatedTrades = (value: unknown): string => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item)).join(', ');
  }
  if (value && typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch (_error) {
      return '';
    }
  }
  if (typeof value === 'string') {
    return value;
  }
  return '';
};

const parseAssociatedTrades = (value: string): string[] | null => {
  const parts = value
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return parts.length ? parts : null;
};

const formatMultiSelect = (value: unknown): string => {
  if (Array.isArray(value)) {
    return value.map((item) => String(item)).join('\n');
  }
  if (typeof value === 'string') {
    return value;
  }
  return '';
};

const parseMultiSelect = (value: string): string[] | null => {
  const parts = value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return parts.length ? parts : null;
};

const resolveNumber = (value: string): number | null => {
  if (!value) {
    return null;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const resolveInputValue = (value: number | string | null | undefined): string => {
  if (value === null || value === undefined) {
    return '';
  }
  return String(value);
};

const getDefaultDate = (value: string | null): string => {
  if (value) {
    return value;
  }
  return new Date().toISOString().slice(0, 10);
};

const getInitialFormState = (
  log: TradeLogRecord | null,
  date: string | null,
  dailyDefaults: LogDefaults,
  weeklyDefaults: WeeklyDefaults
): LogFormState => {
  const baseType = log?.type ?? 'daily';
  const baseDate = log?.date ?? getDefaultDate(date ?? dailyDefaults.date);

  return {
    date: baseDate,
    type: baseType,
    tradesCount: resolveInputValue(log?.trades_count ?? dailyDefaults.tradesCount),
    overallFeeling: log?.overall_feeling ?? dailyDefaults.overallFeeling,
    factRecord: log?.fact_record ?? '',
    learningPoints: log?.learning_points ?? '',
    improvementDirection: log?.improvement_direction ?? '',
    selfAffirmation: log?.self_affirmation ?? '',
    associatedTrades: formatAssociatedTrades(
      log?.associated_trades ??
        (baseType === 'weekly' ? weeklyDefaults.associatedTrades : dailyDefaults.associatedTrades)
    ),
    weeklyTotalTrades: resolveInputValue(log?.weekly_total_trades ?? weeklyDefaults.metrics.weeklyTotalTrades),
    weeklyPnlResult: resolveInputValue(log?.weekly_pnl_result ?? weeklyDefaults.metrics.weeklyPnlResult),
    weeklyMaxWin: resolveInputValue(log?.weekly_max_win ?? weeklyDefaults.metrics.weeklyMaxWin),
    weeklyMaxLoss: resolveInputValue(log?.weekly_max_loss ?? weeklyDefaults.metrics.weeklyMaxLoss),
    weeklyWinRate: resolveInputValue(log?.weekly_win_rate ?? weeklyDefaults.metrics.weeklyWinRate),
    followsDailyLimit: log?.follows_daily_limit ?? weeklyDefaults.metrics.followsDailyLimit,
    successPlannedTrades: formatMultiSelect(log?.success_planned_trades),
    mistakeViolatedPlans: formatMultiSelect(log?.mistake_violated_plans),
    mistakeEmotionalFactors: formatMultiSelect(log?.mistake_emotional_factors),
    nextGoodHabit: log?.next_good_habit ?? '',
    nextMistakeToAvoid: log?.next_mistake_to_avoid ?? '',
    nextSpecificActions: log?.next_specific_actions ?? '',
    weeklyAffirmation: log?.weekly_affirmation ?? '',
    systemStrategyImprovement: log?.system_strategy_improvement ?? '',
    llmLogId: log?.llm_log_id ?? ''
  };
};

function LogModal({
  open,
  mode,
  log,
  date,
  dailyDefaults,
  weeklyDefaults,
  onClose,
  onSave,
  onEdit,
  onGenerateAi,
  aiCreditEstimate = null,
  aiGenerating = false,
  saving = false,
  aiMessage = null,
  aiMessageLevel = 'info'
}: LogModalProps) {
  const { t } = useTranslation();
  const aiCostTitle = aiCreditEstimate === null
    ? t('pnl_calendar.log_modal.ai.credit_unknown', 'AI generation consumes credits. The estimate is currently unavailable; actual usage is billed by the cloud platform based on model token usage.')
    : t('pnl_calendar.log_modal.ai.credit_estimate', { defaultValue: 'Estimated AI generation cost: about {{credits}} credit. Actual usage is billed by the cloud platform based on model token usage.', credits: aiCreditEstimate });
  const formRef = useRef<HTMLFormElement | null>(null);
  const [form, setForm] = useState<LogFormState>(() =>
    getInitialFormState(log, date, dailyDefaults, weeklyDefaults)
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    setForm(getInitialFormState(log, date, dailyDefaults, weeklyDefaults));
  }, [open, mode, log, date, dailyDefaults, weeklyDefaults]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const resizeAll = () => {
      const container = formRef.current;
      if (!container) {
        return;
      }
      const textareas = Array.from(container.querySelectorAll('textarea'));
      textareas.forEach((textarea) => {
        textarea.style.height = 'auto';
        textarea.style.height = `${textarea.scrollHeight}px`;
      });
    };
    const frame = requestAnimationFrame(resizeAll);
    return () => cancelAnimationFrame(frame);
  }, [open, form, mode]);

  const readOnly = mode === 'view';
  const isWeekly = form.type === 'weekly';
  const modalTitle = mode === 'create' ? t('pnl_calendar.log_modal.create_title') : t('pnl_calendar.log_modal.title');
  const modalSubtitle = useMemo(() => {
    if (mode === 'create') {
      return t('pnl_calendar.log_modal.create_subtitle');
    }
    return log
      ? t('pnl_calendar.log_modal.subtitle_with_date', {
          date: log.date,
          type: log.type === 'weekly' ? t('pnl_calendar.logs.type_weekly') : t('pnl_calendar.logs.type_daily')
        })
      : undefined;
  }, [log, mode, t]);

  const handleFieldChange =
    (key: keyof LogFormState) =>
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
      const value = event.target.value;
      if (event.target instanceof HTMLTextAreaElement) {
        event.target.style.height = 'auto';
        event.target.style.height = `${event.target.scrollHeight}px`;
      }
      setForm((prev) => ({ ...prev, [key]: value }));
    };

  const handleTypeChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextType = event.target.value as TradeLogType;
    setForm((prev) => {
      const associatedTrades = formatAssociatedTrades(
        nextType === 'weekly' ? weeklyDefaults.associatedTrades : dailyDefaults.associatedTrades
      );
      const shouldUpdateAssociated = mode === 'create' || prev.associatedTrades.trim() === '';
      return {
        ...prev,
        type: nextType,
        tradesCount: nextType === 'daily' ? resolveInputValue(dailyDefaults.tradesCount) : prev.tradesCount,
        overallFeeling: nextType === 'daily' ? dailyDefaults.overallFeeling : prev.overallFeeling,
        associatedTrades: shouldUpdateAssociated ? associatedTrades : prev.associatedTrades
      };
    });
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    handleSave();
  };

  const handleSave = () => {
    if (readOnly) {
      return;
    }

    const payload: TradeLogPayload = {
      date: form.date,
      type: form.type,
      associated_trades: parseAssociatedTrades(form.associatedTrades)
    };

    if (form.type === 'daily') {
      payload.trades_count = resolveNumber(form.tradesCount);
      payload.overall_feeling = form.overallFeeling || null;
      payload.fact_record = form.factRecord || null;
      payload.learning_points = form.learningPoints || null;
      payload.improvement_direction = form.improvementDirection || null;
      payload.self_affirmation = form.selfAffirmation || null;
      payload.system_strategy_improvement = form.systemStrategyImprovement || null;
    } else {
      payload.success_planned_trades = parseMultiSelect(form.successPlannedTrades);
      payload.mistake_violated_plans = parseMultiSelect(form.mistakeViolatedPlans);
      payload.mistake_emotional_factors = parseMultiSelect(form.mistakeEmotionalFactors);
      payload.next_good_habit = form.nextGoodHabit || null;
      payload.next_mistake_to_avoid = form.nextMistakeToAvoid || null;
      payload.next_specific_actions = form.nextSpecificActions || null;
      payload.weekly_affirmation = form.weeklyAffirmation || null;
      payload.system_strategy_improvement = form.systemStrategyImprovement || null;
    }
    payload.llm_log_id = form.llmLogId || null;

    onSave(payload, log?.id);
  };

  const handleGenerateAi = () => {
    const currentPayload: TradeLogPayload = {
      date: form.date,
      type: form.type,
      associated_trades: parseAssociatedTrades(form.associatedTrades),
      trades_count: resolveNumber(form.tradesCount),
      overall_feeling: form.overallFeeling || null,
      fact_record: form.factRecord || null,
      learning_points: form.learningPoints || null,
      improvement_direction: form.improvementDirection || null,
      self_affirmation: form.selfAffirmation || null,
      success_planned_trades: parseMultiSelect(form.successPlannedTrades),
      mistake_violated_plans: parseMultiSelect(form.mistakeViolatedPlans),
      mistake_emotional_factors: parseMultiSelect(form.mistakeEmotionalFactors),
      next_good_habit: form.nextGoodHabit || null,
      next_mistake_to_avoid: form.nextMistakeToAvoid || null,
      next_specific_actions: form.nextSpecificActions || null,
      weekly_affirmation: form.weeklyAffirmation || null,
      system_strategy_improvement: form.systemStrategyImprovement || null,
      llm_log_id: form.llmLogId || null
    };
    onGenerateAi({ type: form.type, date: form.date, current: currentPayload, logId: log?.id });
  };

  const renderWeeklyMetrics = () => (
    <div className={styles.logMetrics}>
      <div className={styles.logMetricItem}>
        <span>{t('pnl_calendar.log_modal.weekly_total_trades')}</span>
        <strong>{form.weeklyTotalTrades || t('pnl_calendar.common.empty')}</strong>
      </div>
      <div className={styles.logMetricItem}>
        <span>{t('pnl_calendar.log_modal.weekly_pnl')}</span>
        <strong>{form.weeklyPnlResult || t('pnl_calendar.common.empty')}</strong>
      </div>
      <div className={styles.logMetricItem}>
        <span>{t('pnl_calendar.log_modal.weekly_max_win')}</span>
        <strong>{form.weeklyMaxWin || t('pnl_calendar.common.empty')}</strong>
      </div>
      <div className={styles.logMetricItem}>
        <span>{t('pnl_calendar.log_modal.weekly_max_loss')}</span>
        <strong>{form.weeklyMaxLoss || t('pnl_calendar.common.empty')}</strong>
      </div>
      <div className={styles.logMetricItem}>
        <span>{t('pnl_calendar.log_modal.weekly_win_rate')}</span>
        <strong>
          {form.weeklyWinRate
            ? t('pnl_calendar.common.percent', { value: (Number(form.weeklyWinRate) * 100).toFixed(1) })
            : t('pnl_calendar.common.empty')}
        </strong>
      </div>
      <div className={styles.logMetricItem}>
        <span>{t('pnl_calendar.log_modal.follows_daily_limit')}</span>
        <strong>
          {form.followsDailyLimit === null
            ? t('pnl_calendar.common.empty')
            : form.followsDailyLimit
            ? t('pnl_calendar.common.yes')
            : t('pnl_calendar.common.no')}
        </strong>
      </div>
    </div>
  );

  return (
    <Modal
      open={open}
      title={modalTitle}
      subtitle={modalSubtitle}
      onClose={onClose}
      size="lg"
    >
      <form ref={formRef} className={styles.logForm} onSubmit={handleSubmit}>
        <div className={styles.logFormRow}>
          <div className={styles.logFormGroup}>
            <label className={styles.logFormLabel} htmlFor="trade-log-date">
              {t('pnl_calendar.log_modal.fields.date')}
            </label>
            <input
              id="trade-log-date"
              type="date"
              className={styles.logFormInput}
              value={form.date}
              onChange={handleFieldChange('date')}
              disabled={readOnly}
            />
          </div>
          <div className={styles.logFormGroup}>
            <label className={styles.logFormLabel} htmlFor="trade-log-type">
              {t('pnl_calendar.log_modal.fields.type')}
            </label>
            <select
              id="trade-log-type"
              className={styles.logFormSelect}
              value={form.type}
              onChange={handleTypeChange}
              disabled={readOnly}
            >
              <option value="daily">{t('pnl_calendar.logs.type_daily')}</option>
              <option value="weekly">{t('pnl_calendar.logs.type_weekly')}</option>
              <option value="monthly">{t('pnl_calendar.logs.type_monthly', 'Monthly Review')}</option>
              <option value="yearly">{t('pnl_calendar.logs.type_yearly', 'Yearly Review')}</option>
            </select>
          </div>
          <div className={styles.logFormGroup}>
            <label className={styles.logFormLabel} htmlFor="trade-log-associated">
              {t('pnl_calendar.log_modal.fields.associated_trades')}
            </label>
            <input
              id="trade-log-associated"
              type="text"
              className={styles.logFormInput}
              value={form.associatedTrades}
              onChange={handleFieldChange('associatedTrades')}
              placeholder={t('pnl_calendar.log_modal.placeholders.comma_split')}
              disabled={readOnly}
            />
            <span className={styles.logFormHint}>{t('pnl_calendar.log_modal.hints.associated_trades')}</span>
          </div>
        </div>

        {isWeekly ? (
          <div className={styles.logSection}>
            <div className={styles.logSectionHeader}>
              <h4 className={styles.logSectionTitle}>{t('pnl_calendar.log_modal.weekly_section')}</h4>
            </div>
            {renderWeeklyMetrics()}
            <div className={styles.logFormGrid}>
              <div className={styles.logFormGroup}>
                <label className={styles.logFormLabel} htmlFor="trade-log-success">
                  {t('pnl_calendar.log_modal.weekly.success_planned')}
                </label>
                <textarea
                  id="trade-log-success"
                  className={styles.logFormTextarea}
                  value={form.successPlannedTrades}
                  onChange={handleFieldChange('successPlannedTrades')}
                  placeholder={t('pnl_calendar.log_modal.placeholders.multi_line')}
                  disabled={readOnly}
                />
              </div>
              <div className={styles.logFormGroup}>
                <label className={styles.logFormLabel} htmlFor="trade-log-violated">
                  {t('pnl_calendar.log_modal.weekly.mistake_violated')}
                </label>
                <textarea
                  id="trade-log-violated"
                  className={styles.logFormTextarea}
                  value={form.mistakeViolatedPlans}
                  onChange={handleFieldChange('mistakeViolatedPlans')}
                  placeholder={t('pnl_calendar.log_modal.placeholders.multi_line')}
                  disabled={readOnly}
                />
              </div>
              <div className={styles.logFormGroup}>
                <label className={styles.logFormLabel} htmlFor="trade-log-emotional">
                  {t('pnl_calendar.log_modal.weekly.mistake_emotional')}
                </label>
                <textarea
                  id="trade-log-emotional"
                  className={styles.logFormTextarea}
                  value={form.mistakeEmotionalFactors}
                  onChange={handleFieldChange('mistakeEmotionalFactors')}
                  placeholder={t('pnl_calendar.log_modal.placeholders.multi_line')}
                  disabled={readOnly}
                />
              </div>
              <div className={styles.logFormGroup}>
                <label className={styles.logFormLabel} htmlFor="trade-log-good-habit">
                  {t('pnl_calendar.log_modal.weekly.next_good_habit')}
                </label>
                <input
                  id="trade-log-good-habit"
                  type="text"
                  className={styles.logFormInput}
                  value={form.nextGoodHabit}
                  onChange={handleFieldChange('nextGoodHabit')}
                  disabled={readOnly}
                />
              </div>
              <div className={styles.logFormGroup}>
                <label className={styles.logFormLabel} htmlFor="trade-log-avoid">
                  {t('pnl_calendar.log_modal.weekly.next_mistake_avoid')}
                </label>
                <input
                  id="trade-log-avoid"
                  type="text"
                  className={styles.logFormInput}
                  value={form.nextMistakeToAvoid}
                  onChange={handleFieldChange('nextMistakeToAvoid')}
                  disabled={readOnly}
                />
              </div>
            </div>
            <div className={styles.logFormGroup}>
              <label className={styles.logFormLabel} htmlFor="trade-log-actions">
                {t('pnl_calendar.log_modal.weekly.next_actions')}
              </label>
              <textarea
                id="trade-log-actions"
                className={styles.logFormTextarea}
                value={form.nextSpecificActions}
                onChange={handleFieldChange('nextSpecificActions')}
                disabled={readOnly}
              />
            </div>
            <div className={styles.logFormGroup}>
              <label className={styles.logFormLabel} htmlFor="trade-log-weekly-affirmation">
                {t('pnl_calendar.log_modal.weekly.affirmation')}
              </label>
              <textarea
                id="trade-log-weekly-affirmation"
                className={styles.logFormTextarea}
                value={form.weeklyAffirmation}
                onChange={handleFieldChange('weeklyAffirmation')}
                disabled={readOnly}
              />
            </div>
            <div className={styles.logFormGroup}>
              <label className={styles.logFormLabel} htmlFor="trade-log-system-strategy-improvement">
                {t('pnl_calendar.log_modal.improvement_suggestions', 'System and Strategy Improvement Suggestions (Markdown)')}
              </label>
              <textarea
                id="trade-log-system-strategy-improvement"
                className={styles.logFormTextarea}
                value={form.systemStrategyImprovement}
                onChange={handleFieldChange('systemStrategyImprovement')}
                disabled={readOnly}
              />
            </div>
          </div>
        ) : (
          <div className={styles.logSection}>
            <div className={styles.logSectionHeader}>
              <h4 className={styles.logSectionTitle}>{t('pnl_calendar.log_modal.daily_section')}</h4>
              <div className={styles.logSectionTradeCount}>
                <label className={styles.logFormLabel} htmlFor="trade-log-trades-count">
                  {t('pnl_calendar.log_modal.daily.trades_count')}
                </label>
                <input
                  id="trade-log-trades-count"
                  type="number"
                  min={0}
                  className={styles.logFormInput}
                  value={form.tradesCount}
                  onChange={handleFieldChange('tradesCount')}
                  disabled={readOnly}
                />
              </div>
            </div>
            <div className={styles.logFormGroup}>
              <label className={styles.logFormLabel} htmlFor="trade-log-feeling">
                {t('pnl_calendar.log_modal.daily.overall_feeling')}
              </label>
              <textarea
                id="trade-log-feeling"
                className={styles.logFormTextarea}
                value={form.overallFeeling}
                onChange={handleFieldChange('overallFeeling')}
                disabled={readOnly}
              />
            </div>
            <div className={styles.logFormGroup}>
              <label className={styles.logFormLabel} htmlFor="trade-log-fact">
                {t('pnl_calendar.log_modal.daily.fact_record')}
              </label>
              <textarea
                id="trade-log-fact"
                className={styles.logFormTextarea}
                value={form.factRecord}
                onChange={handleFieldChange('factRecord')}
                disabled={readOnly}
              />
            </div>
            <div className={styles.logFormGroup}>
              <label className={styles.logFormLabel} htmlFor="trade-log-learning">
                {t('pnl_calendar.log_modal.daily.learning_points')}
              </label>
              <textarea
                id="trade-log-learning"
                className={styles.logFormTextarea}
                value={form.learningPoints}
                onChange={handleFieldChange('learningPoints')}
                disabled={readOnly}
              />
            </div>
            <div className={styles.logFormGroup}>
              <label className={styles.logFormLabel} htmlFor="trade-log-improvement">
                {t('pnl_calendar.log_modal.daily.improvement_direction')}
              </label>
              <textarea
                id="trade-log-improvement"
                className={styles.logFormTextarea}
                value={form.improvementDirection}
                onChange={handleFieldChange('improvementDirection')}
                disabled={readOnly}
              />
            </div>
            <div className={styles.logFormGroup}>
              <label className={styles.logFormLabel} htmlFor="trade-log-affirmation">
                {t('pnl_calendar.log_modal.daily.self_affirmation')}
              </label>
              <textarea
                id="trade-log-affirmation"
                className={styles.logFormTextarea}
                value={form.selfAffirmation}
                onChange={handleFieldChange('selfAffirmation')}
                disabled={readOnly}
              />
            </div>
            <div className={styles.logFormGroup}>
              <label className={styles.logFormLabel} htmlFor="trade-log-system-strategy-improvement-daily">
                {t('pnl_calendar.log_modal.improvement_suggestions', 'System and Strategy Improvement Suggestions (Markdown)')}
              </label>
              <textarea
                id="trade-log-system-strategy-improvement-daily"
                className={styles.logFormTextarea}
                value={form.systemStrategyImprovement}
                onChange={handleFieldChange('systemStrategyImprovement')}
                disabled={readOnly}
              />
            </div>
          </div>
        )}

        {aiMessage ? (
          <div
            className={clsx(styles.logAiMessage, {
              [styles.logAiMessageInfo]: aiMessageLevel === 'info',
              [styles.logAiMessageError]: aiMessageLevel === 'error',
              [styles.logAiMessageSuccess]: aiMessageLevel === 'success'
            })}
          >
            {aiMessage}
          </div>
        ) : null}

        <div className={styles.logFormActions}>
          {mode === 'view' ? (
            <>
              <button type="button" className={styles.logSecondaryButton} onClick={onEdit}>
                {t('pnl_calendar.log_modal.actions.edit')}
              </button>
              <button type="button" className={styles.logPrimaryButton} onClick={onClose}>
                {t('pnl_calendar.log_modal.actions.close')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className={styles.logSecondaryButton}
                onClick={handleGenerateAi}
                disabled={aiGenerating}
                title={aiCostTitle}
              >
                {aiGenerating ? t('pnl_calendar.log_modal.ai.generating', 'Generating with AI…') : t('pnl_calendar.log_modal.ai.generate', 'Generate with AI')}
                <span className={styles.llmCostMark} aria-label={aiCostTitle}>
                  $
                </span>
              </button>
              <button
                type="button"
                className={clsx(styles.logPrimaryButton, {
                  [styles.logPrimaryButtonDisabled]: readOnly
                })}
                disabled={readOnly || saving}
                onClick={handleSave}
              >
                {saving ? t('common.status.saving', 'Saving…') : t('pnl_calendar.log_modal.actions.save')}
              </button>
              <button type="button" className={styles.logSecondaryButton} onClick={onClose}>
                {t('pnl_calendar.log_modal.actions.cancel')}
              </button>
            </>
          )}
        </div>
      </form>
    </Modal>
  );
}

export default LogModal;
