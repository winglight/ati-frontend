import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import zh from './locales/zh.json';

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
  return languages.some((value) => String(value || '').toLowerCase().startsWith('zh')) ? 'zh' : 'en';
};

const getInitialLanguage = (): Language => {
  if (typeof window !== 'undefined') {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  }
  return readBrowserLanguage();
};

i18n
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      zh: { translation: zh }
    },
    lng: getInitialLanguage(),
    fallbackLng: 'en',
    interpolation: { escapeValue: false }
  });

export const setLanguage = (lng: Language): void => {
  i18n.changeLanguage(lng);
  if (typeof window !== 'undefined') {
    window.localStorage.setItem(STORAGE_KEY, lng);
  }
};

export default i18n;
export { useTranslation } from 'react-i18next';
