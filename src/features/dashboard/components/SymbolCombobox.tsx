import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import i18n, { useTranslation } from '@i18n';
import type { SymbolInfo } from '../types';
import { instrumentDisplayLabel } from '@utils/instruments';
import styles from './SymbolCombobox.module.css';

const l = (english: string, chinese: string) =>
  (i18n.resolvedLanguage ?? i18n.language).toLowerCase().startsWith('en') ? english : chinese;

interface SymbolComboboxProps {
  value: string;
  symbols: SymbolInfo[];
  onChange: (symbol: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  ariaDescription?: string;
  historyStorageKey?: string;
  clearable?: boolean;
}

interface ComboboxOption {
  value: string;
  label: string;
  description?: string;
  source: 'history' | 'popular';
}

const STORAGE_KEY = 'dashboard.symbolHistory';
const MAX_HISTORY = 12;

const normalize = (input: string): string => input.trim().toUpperCase();

const toOption = (symbol: SymbolInfo): ComboboxOption => ({
  value: normalize(symbol.symbol),
  label: instrumentDisplayLabel(
    symbol.symbol,
    symbol.secType,
    i18n.resolvedLanguage ?? i18n.language
  ),
  description: symbol.description,
  source: 'popular'
});

const loadHistory = (storageKey: string): ComboboxOption[] => {
  if (typeof window === 'undefined') {
    return [];
  }
  try {
    const text = window.localStorage.getItem(storageKey);
    if (!text) {
      return [];
    }
    const payload = JSON.parse(text) as Array<{ value: string; description?: string }>;
    if (!Array.isArray(payload)) {
      return [];
    }
    return payload
      .map((item) => ({
        value: normalize(item.value),
        label: instrumentDisplayLabel(
          item.value,
          null,
          i18n.resolvedLanguage ?? i18n.language
        ),
        description: item.description,
        source: 'history' as const
      }))
      .filter((item) => item.value.length > 0);
  } catch (error) {
    console.warn('无法解析保存的合约历史：', error);
    return [];
  }
};

const persistHistory = (storageKey: string, items: ComboboxOption[]) => {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    const payload = items.slice(0, MAX_HISTORY).map((item) => ({ value: item.value, description: item.description }));
    window.localStorage.setItem(storageKey, JSON.stringify(payload));
  } catch (error) {
    console.warn('无法写入合约历史：', error);
  }
};

const mergeOptions = (history: ComboboxOption[], popular: ComboboxOption[]): ComboboxOption[] => {
  const map = new Map<string, ComboboxOption>();
  for (const entry of history) {
    if (!map.has(entry.value)) {
      map.set(entry.value, entry);
    }
  }
  for (const entry of popular) {
    if (!map.has(entry.value)) {
      map.set(entry.value, entry);
    }
  }
  return Array.from(map.values());
};

const filterOptions = (options: ComboboxOption[], query: string): ComboboxOption[] => {
  const normalized = normalize(query);
  if (normalized.length < 2) {
    return options;
  }
  return options.filter((option) => {
    if (option.value.includes(normalized)) {
      return true;
    }
    if (option.description) {
      return option.description.toUpperCase().includes(normalized);
    }
    return false;
  });
};

function SymbolCombobox({
  value, symbols, onChange, placeholder, ariaLabel, ariaDescription,
  historyStorageKey = STORAGE_KEY, clearable = false
}: SymbolComboboxProps) {
  useTranslation();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const [history, setHistory] = useState<ComboboxOption[]>([]);
  const [inputValue, setInputValue] = useState(() => normalize(value));
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(-1);

  useEffect(() => {
    setHistory(loadHistory(historyStorageKey));
  }, [historyStorageKey]);

  useEffect(() => {
    setInputValue(normalize(value));
  }, [value]);

  const popularOptions = useMemo(() => symbols.map(toOption), [symbols]);
  const combinedOptions = useMemo(() => mergeOptions(history, popularOptions), [history, popularOptions]);
  const query = clearable && normalize(inputValue) === normalize(value) ? '' : inputValue;
  const filteredOptions = useMemo(() => filterOptions(combinedOptions, query), [combinedOptions, query]);
  const listOpen = open && filteredOptions.length > 0;

  useEffect(() => {
    if (!open || clearable) {
      return;
    }
    const handleClickOutside = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setHighlightIndex(-1);
        if (inputValue.trim().length > 0) {
          onChange(normalize(inputValue));
        }
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open, inputValue, onChange, clearable]);

  useEffect(() => {
    if (!open || highlightIndex < 0) {
      return;
    }
    const list = listRef.current;
    const item = list?.children[highlightIndex] as HTMLElement | undefined;
    if (item && list) {
      const itemTop = item.offsetTop;
      const itemBottom = itemTop + item.offsetHeight;
      if (itemTop < list.scrollTop) {
        list.scrollTop = itemTop;
      } else if (itemBottom > list.scrollTop + list.clientHeight) {
        list.scrollTop = itemBottom - list.clientHeight;
      }
    }
  }, [highlightIndex, open]);

  const handleSelect = (option: ComboboxOption) => {
    const normalizedValue = normalize(option.value);
    setInputValue(normalizedValue);
    setOpen(false);
    setHighlightIndex(-1);
    onChange(normalizedValue);

    const next = [
      {
        ...option,
        value: normalizedValue,
        label: instrumentDisplayLabel(
          normalizedValue,
          null,
          i18n.resolvedLanguage ?? i18n.language
        ),
        source: 'history' as const
      },
      ...history.filter((item) => item.value !== normalizedValue)
    ].slice(0, MAX_HISTORY);
    setHistory(next);
    persistHistory(historyStorageKey, next);
  };

  const commitInput = () => {
    const normalizedValue = normalize(inputValue);
    if (!normalizedValue) {
      if (clearable) {
        setInputValue('');
        setOpen(false);
        setHighlightIndex(-1);
        onChange('');
      }
      return;
    }
    const matched = filteredOptions.find((option) => option.value === normalizedValue);
    if (matched) {
      handleSelect(matched);
      return;
    }
    const synthetic: ComboboxOption = {
      value: normalizedValue,
      label: normalizedValue,
      source: 'history'
    };
    handleSelect(synthetic);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setHighlightIndex((index) => {
        const next = Math.min(filteredOptions.length - 1, index + 1);
        return next;
      });
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightIndex((index) => Math.max(0, index - 1));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (listOpen && highlightIndex >= 0 && highlightIndex < filteredOptions.length) {
        handleSelect(filteredOptions[highlightIndex]);
      } else {
        commitInput();
      }
      return;
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      setOpen(false);
      setHighlightIndex(-1);
      if (clearable) setInputValue(normalize(value));
    }
  };

  return (
    <div
      className={styles.container}
      ref={containerRef}
      onBlur={clearable ? (event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        setOpen(false);
        setHighlightIndex(-1);
        if (normalize(inputValue) !== normalize(value)) commitInput();
      } : undefined}
    >
      <div className={styles.inputWrapper}>
        <input
          ref={inputRef}
          className={styles.input}
          role="combobox"
          aria-label={ariaLabel ?? l('Contract', '合约')}
          aria-description={ariaDescription}
          aria-autocomplete="list"
          aria-expanded={listOpen}
          aria-controls={listOpen ? listId : undefined}
          aria-activedescendant={listOpen && filteredOptions[highlightIndex] ? `${listId}-${highlightIndex}` : undefined}
          value={inputValue}
          placeholder={placeholder ?? l('Enter or select a contract', '输入或选择合约')}
          onChange={(event) => {
            setInputValue(event.target.value);
            setOpen(true);
            setHighlightIndex(-1);
          }}
          onFocus={() => {
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
        />
        <button
          type="button"
          className={styles.toggleButton}
          aria-label={open ? l('Collapse contract list', '收起合约列表') : l('Expand contract list', '展开合约列表')}
          onClick={() => {
            if (clearable) inputRef.current?.focus();
            setOpen(!open);
            setHighlightIndex(-1);
          }}
        >
          <span aria-hidden="true">▾</span>
        </button>
      </div>
      {listOpen ? (
        <ul id={listId} className={styles.dropdown} ref={listRef} role="listbox" aria-label={ariaLabel ?? l('Contracts', '合约列表')}>
          {filteredOptions.map((option, index) => (
            <li
              key={`${option.source}:${option.value}`}
              id={`${listId}-${index}`}
              className={`${styles.option} ${index === highlightIndex ? styles.optionActive : ''}`.trim()}
              role="option"
              aria-selected={index === highlightIndex}
              onMouseDown={(event) => {
                event.preventDefault();
                handleSelect(option);
              }}
            >
              <div className={styles.optionLabel}>{option.label}</div>
              {option.description ? <div className={styles.optionDescription}>{option.description}</div> : null}
              <span className={styles.optionBadge}>{option.source === 'history' ? l('History', '历史') : l('Popular', '热门')}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export default SymbolCombobox;
