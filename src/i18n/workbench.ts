import i18n, {useTranslation} from './index';
import en from './locales/workbench.en.json';
import zh from './locales/workbench.zh.json';
// Natural-language source keys keep labels shared across pages and dialogs.
i18n.addResourceBundle('en', 'workbench', en, true, true);
i18n.addResourceBundle('zh', 'workbench', zh, true, true);
export const wt = (key: keyof typeof en, values?: Record<string, unknown>): string =>
  String(i18n.t(key, {ns: 'workbench', keySeparator: false, ...values}));
export const useWorkbenchLocale = () => { useTranslation('workbench'); };
