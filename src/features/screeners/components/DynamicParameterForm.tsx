import styles from './screeners.module.css';

export interface ParameterControl {
  key: string;
  label: string;
  type: 'text' | 'number' | 'boolean' | 'time' | 'select';
  min?: number;
  max?: number;
  step?: number;
  options?: Array<string | { value: string; label: string }>;
  hint?: string;
}

interface Props {
  controls: ParameterControl[];
  values: Record<string, unknown>;
  onChange: (key: string, value: unknown) => void;
  className?: string;
}

export default function DynamicParameterForm({ controls, values, onChange, className }: Props) {
  return (
    <div className={`${styles.formGrid} ${className ?? ''}`.trim()}>
      {controls.map((control) => (
        <label className={styles.fieldLabel} key={control.key} title={control.hint}>
          <span>{control.label}</span>
          {control.type === 'boolean' ? (
            <input type="checkbox" checked={Boolean(values[control.key])} onChange={(event) => onChange(control.key, event.target.checked)} />
          ) : control.type === 'select' ? (
            <select value={String(values[control.key] ?? '')} onChange={(event) => onChange(control.key, event.target.value)}>
              {control.options?.map((option) => {
                const value = typeof option === 'string' ? option : option.value;
                const label = typeof option === 'string' ? option : option.label;
                return <option key={value} value={value}>{label}</option>;
              })}
            </select>
          ) : (
            <input
              type={control.type}
              value={String(values[control.key] ?? '')}
              min={control.min}
              max={control.max}
              step={control.step}
              onChange={(event) => onChange(
                control.key,
                control.type === 'number' ? Number(event.target.value) : event.target.value
              )}
            />
          )}
          {control.hint ? <small>{control.hint}</small> : null}
        </label>
      ))}
    </div>
  );
}
