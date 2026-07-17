import { ChangeEvent } from 'react';
import i18n, { useTranslation } from '@i18n';
import styles from './DocsAuthSettings.module.css';

const l = (english: string, chinese: string) =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

export interface DocsAuthSettingsProps {
  headerName: string;
  headerValue: string;
  onChange: (name: string, value: string) => void;
  onReset: () => void;
}

const normalize = (value: string): string => value.replace(/\s+/g, ' ').trim();

function DocsAuthSettings({ headerName, headerValue, onChange, onReset }: DocsAuthSettingsProps) {
  useTranslation();
  const handleNameChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(normalize(event.target.value), headerValue);
  };

  const handleValueChange = (event: ChangeEvent<HTMLInputElement>) => {
    onChange(headerName, event.target.value);
  };

  return (
    <section className={styles.section}>
      <div className={styles.sectionHeader}>
        <div>
          <h2 className={styles.sectionTitle}>{l('Authentication Header', '鉴权 Header 设置')}</h2>
          <p className={styles.sectionDescription}>
            {l('Configure the authentication header included automatically in API test requests.', '配置全局鉴权 Header，接口调试时会自动携带该配置。可根据部署环境填写 Token 或其他认证信息。')}
          </p>
        </div>
        <button type="button" className={styles.resetButton} onClick={onReset}>
          {l('Reset', '重置')}
        </button>
      </div>
      <div className={styles.formGrid}>
        <label className={styles.inputGroup}>
          <span className={styles.inputLabel}>{l('Header Name', 'Header 名称')}</span>
          <input
            className={styles.input}
            placeholder={l('For example, Authorization', '例如 Authorization')}
            value={headerName}
            onChange={handleNameChange}
            spellCheck={false}
          />
        </label>
        <label className={styles.inputGroup}>
          <span className={styles.inputLabel}>{l('Header Value', 'Header 值')}</span>
          <input
            className={styles.input}
            placeholder={l('For example, Bearer <token>', '例如 Bearer <token>')}
            value={headerValue}
            onChange={handleValueChange}
            spellCheck={false}
          />
        </label>
      </div>
    </section>
  );
}

export default DocsAuthSettings;
