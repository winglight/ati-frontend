import type { ScreenerCapabilityProfile } from '../types';
import styles from './screeners.module.css';

interface Props {
  capability: ScreenerCapabilityProfile | null;
  step: string;
}

export default function AdapterContextBanner({ capability, step }: Props) {
  if (!capability) {
    return <div className={styles.adapterBanner}>正在加载当前 Broker Adapter 的能力…</div>;
  }
  const stepProfile = capability.steps[step] ?? {};
  return (
    <div className={styles.adapterBanner} role="status">
      <span className={styles.adapterMark}>ADAPTER</span>
      <strong>{capability.adapter.displayName}</strong>
      <span>{capability.adapter.environment}</span>
      <span className={styles.adapterBinding}>Definition 创建后绑定不可更改</span>
      {stepProfile.supported === false ? <span className={styles.blockingText}>当前步骤不受支持</span> : null}
    </div>
  );
}
