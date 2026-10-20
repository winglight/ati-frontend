import type { AccountRiskIdentity } from '@services/riskApi';
import i18n, { useTranslation } from '@i18n';
import styles from './NotificationCenterModal.module.css';

const l = (english: string, chinese: string): string =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

type Readiness = 'verified' | 'unverified' | 'unknown';

const booleanReadiness = (value: unknown): Readiness =>
  value === true ? 'verified' : value === false ? 'unverified' : 'unknown';

const readinessLabel = (value: Readiness): string => value === 'verified'
  ? l('Verified', '已验证') : value === 'unverified' ? l('Unverified', '未验证') : l('Unknown', '未知');

/** Read-only interpretation of existing diagnostic flags, never a trading or clear authorization. */
function AccountRiskReadiness({ identity }: { identity: AccountRiskIdentity | null | undefined }) {
  useTranslation();
  const checks = [
    { key: 'verified', label: l('Account identity', '账户身份'), state: booleanReadiness(identity?.verified) },
    { key: 'equityBaselineReady', label: l('Equity baseline', '权益基线'), state: booleanReadiness(identity?.equityBaselineReady) },
    { key: 'tradeLossStreakEvidence', label: l('Scoped trade history', '账户范围内交易历史'),
      state: identity?.tradeLossStreakEvidence === 'VERIFIED' ? 'verified' as const
        : identity?.tradeLossStreakEvidence === 'UNVERIFIED' ? 'unverified' as const : 'unknown' as const }
  ];
  const legacyState = identity?.legacyIdentityUnverified === true ? 'unverified'
    : identity?.legacyIdentityUnverified === false ? 'verified' : 'unknown';
  const unverifiedLabels = checks.filter((check) => check.state === 'unverified').map((check) => check.label);
  if (legacyState === 'unverified') unverifiedLabels.push(l('Legacy identity hold', '旧身份阻断'));
  const unknowns = checks.filter((check) => check.state === 'unknown').map((check) => check.label);
  if (legacyState === 'unknown') unknowns.push(l('Legacy identity hold', '旧身份阻断'));
  const scopeAvailable = typeof identity?.scopeHash === 'string' && identity.scopeHash.trim().length > 0;
  const scopeMissing = identity?.scopeHash === null || identity?.scopeHash === '' ||
    (typeof identity?.scopeHash === 'string' && !identity.scopeHash.trim());

  return (
    <section className={styles.detailsSection} aria-label={l('Account risk diagnostics', '账户风控诊断')}>
      <h4 className={styles.detailsTitle}>{l('Account risk diagnostics', '账户风控诊断')}</h4>
      <p className={styles.readinessNote}>{l(
        'Read-only status of the returned diagnostic fields. Unverified information does not by itself mean trading is blocked.',
        '以下仅展示后端返回的诊断字段，未验证信息本身不代表交易被阻断。'
      )}</p>
      {!identity ? <p className={styles.readinessNote}>{l(
        'The backend did not return account risk identity diagnostics. Missing evidence is unknown, not verified or failed.',
        '后端未返回账户风控身份诊断。缺失证据标为未知，不视为验证通过或失败。'
      )}</p> : null}
      <dl className={styles.readinessGrid}>
        {checks.map((check) => (
          <div className={styles.detailsCard} key={check.key}>
            <dt className={styles.detailsLabel}>{check.label}</dt>
            <dd className={styles.readinessValue} data-readiness={check.state}>{readinessLabel(check.state)}</dd>
          </div>
        ))}
        <div className={styles.detailsCard}>
          <dt className={styles.detailsLabel}>{l('Legacy identity hold', '旧身份阻断')}</dt>
          <dd className={styles.readinessValue} data-readiness={legacyState}>{legacyState === 'unverified'
            ? l('Unverified: legacy hold present', '未验证：存在旧身份阻断')
            : legacyState === 'verified' ? l('No legacy hold reported', '未报告旧身份阻断') : readinessLabel('unknown')}</dd>
        </div>
        <div className={styles.detailsCard}>
          <dt className={styles.detailsLabel}>{l('Diagnostics schema', '诊断协议')}</dt>
          <dd className={styles.readinessValue}>{identity?.schemaVersion === 'account-risk-identity.v2'
            ? 'account-risk-identity.v2' : l('Unknown (missing or unsupported)', '未知（缺失或不支持）')}</dd>
        </div>
        <div className={styles.detailsCard}>
          <dt className={styles.detailsLabel}>{l('Scope fingerprint', '账户范围指纹')}</dt>
          <dd className={styles.readinessValue}>{scopeAvailable ? l('Available', '已提供')
            : scopeMissing ? l('Unavailable', '未提供') : readinessLabel('unknown')}</dd>
        </div>
      </dl>
      <div className={styles.detailsCard}>
        <span className={styles.detailsLabel}>{l('Unverified diagnostic information', '未验证的诊断信息')}</span>
        {unverifiedLabels.length ? <ul className={styles.readinessList}>{unverifiedLabels.map((label) => <li key={label}>{label}</li>)}</ul>
          : <span className={styles.detailsValue}>{l('No unverified information reported by these fields', '这些字段未报告未验证信息')}</span>}
      </div>
      {unknowns.length ? <div className={styles.detailsCard}>
        <span className={styles.detailsLabel}>{l('Unknown diagnostic information', '未知的诊断信息')}</span>
        <ul className={styles.readinessList}>{unknowns.map((label) => <li key={label}>{label}</li>)}</ul>
      </div> : null}
      <p className={styles.readinessNote}>{l(
        'Scope match: unknown. The response does not independently report a scope-match result; a fingerprint alone does not verify it. Active risk limits and existing halts still apply.',
        '账户范围匹配：未知。返回数据未单独提供范围匹配结果，不能仅凭范围指纹判定匹配。当前风控限制和已有阻断仍然有效。'
      )}</p>
    </section>
  );
}

export default AccountRiskReadiness;
