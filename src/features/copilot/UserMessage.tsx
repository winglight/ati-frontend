import { useState } from 'react';
import { useTranslation } from '@i18n';
import styles from './CopilotPanel.module.css';

export default function UserMessage({ text, onResend, resendDisabled }: {
  text: string;
  onResend?: () => void;
  resendDisabled: boolean;
}) {
  const { t } = useTranslation();
  const [copyStatus, setCopyStatus] = useState<'copied' | 'copyFailed' | null>(null);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('copyFailed');
    }
  };

  return <div className={styles.userMessage}>
    <div className={styles.question}>{text}</div>
    {text.trim() && <div className={styles.messageActions}>
      {copyStatus && <span role="status">{t('copilot.message.' + copyStatus)}</span>}
      <button type="button" className={styles.textButton} onClick={() => void copy()}>{t('copilot.message.copy')}</button>
      {onResend && <button type="button" className={styles.textButton} disabled={resendDisabled} onClick={onResend}>{t('copilot.message.resend')}</button>}
    </div>}
  </div>;
}
