import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { searchScreenerCatalog } from '@services/screenersApi';
import styles from './screeners.module.css';
import { useTranslation } from '@i18n';

export interface CatalogItem {
  key?: string;
  name?: string;
  description?: string;
  item_key?: string;
  value_type?: string | null;
  operators?: string[];
  enumValues?: string[];
}

interface Props {
  kind: string;
  label: string;
  value?: CatalogItem | null;
  onChange: (value: CatalogItem) => void;
}

const SEARCH_DEBOUNCE_MS = 200;

export default function CatalogCombobox({ kind, label, value, onChange }: Props) {
  const { t } = useTranslation();
  const listId = useId();
  const controllerRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [query, setQuery] = useState(value?.name ?? value?.key ?? '');
  const [items, setItems] = useState<CatalogItem[]>([]);
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(
    () => () => {
      if (debounceRef.current !== null) {
        clearTimeout(debounceRef.current);
      }
      controllerRef.current?.abort();
    },
    []
  );
  useEffect(() => {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    controllerRef.current?.abort();
    setQuery(value?.name ?? value?.key ?? value?.item_key ?? '');
  }, [value]);

  const runSearch = async (next: string) => {
    const controller = new AbortController();
    controllerRef.current = controller;
    try {
      const result = await searchScreenerCatalog(next.trim(), kind, controller.signal);
      setItems(result.items as CatalogItem[]);
      setActive(0);
      setOpen(true);
    } catch {
      if (!controller.signal.aborted) {
        setItems([]);
      }
    }
  };

  const scheduleSearch = (next: string) => {
    setQuery(next);
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    controllerRef.current?.abort();
    if (next.trim().length < 3) {
      setItems([]);
      setOpen(false);
      return;
    }
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      void runSearch(next);
    }, SEARCH_DEBOUNCE_MS);
  };

  const select = (item: CatalogItem) => {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    controllerRef.current?.abort();
    onChange(item);
    setQuery(item.name ?? item.key ?? item.item_key ?? '');
    setOpen(false);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (open && event.key === 'Escape') {
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (!open || !items.length) {
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((current) => Math.min(items.length - 1, current + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => Math.max(0, current - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      select(items[active]);
    }
  };

  return (
    <label className={styles.fieldLabel}>
      <span>{label}</span>
      <input
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        value={query}
        placeholder={t('screeners.wizard.catalog.searchPlaceholder')}
        onChange={(event) => scheduleSearch(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {open ? (
        <ul id={listId} role="listbox" className={styles.comboList}>
          {items.map((item, index) => {
            const key = item.key ?? item.item_key ?? String(index);
            return (
              <li
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                className={index === active ? styles.comboActive : undefined}
                key={key}
                title={item.description}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(item)}
              >
                <strong>{item.name ?? key}</strong>
                <code>{key}</code>
                {item.description ? <small>{item.description}</small> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </label>
  );
}
