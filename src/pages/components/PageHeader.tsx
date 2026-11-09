import {wt, useWorkbenchLocale} from '@i18n/workbench';
import { ReactNode } from 'react';
import styles from './PageHeader.module.css';
import { Link, useInRouterContext } from 'react-router-dom';
import { useTranslation } from '@i18n';

interface HeaderAction {
  label: string;
  variant: 'primary' | 'outline';
  onClick?: () => void;
  disabled?: boolean;
}

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: HeaderAction[];
  headerMeta?: ReactNode;
  toolbar?: ReactNode;
}

function PageHeader({ title, description, actions, headerMeta, toolbar }: PageHeaderProps) {
  useWorkbenchLocale();
  const {i18n}=useTranslation();
  const en=(i18n.resolvedLanguage??i18n.language).startsWith('en');
  const inRouter=useInRouterContext();
  return (
    <div className={`${styles.header} ${toolbar ? styles.withToolbar : ''}`}>
      <div>
        {inRouter ? <Link to="/" className={styles.backLink}>← {en?'Trading workspace':wt("交易工作台")}</Link> : <a href="/" className={styles.backLink}>← {en?'Trading workspace':wt("交易工作台")}</a>}
        <div className={styles.titleRow}>
          <h1 className={styles.title}>{title}</h1>
          {headerMeta ? <div className={styles.headerMeta}>{headerMeta}</div> : null}
        </div>
        {description ? <p className={styles.description}>{description}</p> : null}
      </div>
      {toolbar || (actions && actions.length > 0) ? (
        <div className={styles.actions}>
          {toolbar}
          {actions?.map((action) => (
            <button
              key={action.label}
              type="button"
              className={styles[action.variant]}
              onClick={action.onClick}
              disabled={action.disabled}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default PageHeader;
