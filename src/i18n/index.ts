import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import zh from './locales/zh.json';
import screenerBindingsEn from './locales/screenerBindings.en.json';
import screenerBindingsZh from './locales/screenerBindings.zh.json';

const STORAGE_KEY = 'algotrader.language';

export type Language = 'zh' | 'en';

export const normalizeLanguage = (value: unknown): Language => {
  return value === 'zh' ? 'zh' : 'en';
};

export const readBrowserLanguage = (): Language => {
  if (typeof navigator === 'undefined') {
    return 'en';
  }
  const languages = Array.isArray(navigator.languages) && navigator.languages.length > 0
    ? navigator.languages
    : [navigator.language];
  for (const value of languages) {
    const primary = String(value || '').toLowerCase().split(/[-_]/)[0];
    if (primary === 'zh' || primary === 'en') return primary;
  }
  return 'en';
};

const getInitialLanguage = (): Language => {
  if (typeof window !== 'undefined') {
    const saved = (() => {
      try { return window.localStorage.getItem(STORAGE_KEY); } catch { return null; }
    })();
    if (saved === 'zh' || saved === 'en') return saved;
  }
  return readBrowserLanguage();
};

i18n
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en, screenerBindings: screenerBindingsEn },
      zh: { translation: zh, screenerBindings: screenerBindingsZh }
    },
    lng: getInitialLanguage(),
    fallbackLng: 'en',
    interpolation: { escapeValue: false }
  });

const syncDocumentLanguage = (language: string) => {
  if (typeof document !== 'undefined') document.documentElement.lang = language.startsWith('zh') ? 'zh-CN' : 'en';
};
i18n.on('languageChanged', syncDocumentLanguage);
syncDocumentLanguage(i18n.language);

export const setLanguage = (lng: Language): void => {
  i18n.changeLanguage(lng);
  if (typeof window !== 'undefined') {
    try { window.localStorage.setItem(STORAGE_KEY, lng); } catch { /* Storage may be disabled. */ }
  }
};

export default i18n;
export { useTranslation } from 'react-i18next';
