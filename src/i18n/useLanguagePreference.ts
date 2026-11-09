import { useCallback, useEffect, useRef } from 'react';
import i18n, { readBrowserLanguage, setLanguage, type Language } from './index';
import { updateUserPreferences, type SessionUser } from '../services/authApi';

const keyFor = (username: string): string => `algotrader.language.user:${encodeURIComponent(username)}`;
const remembered = new Map<string, Language>();
const saves = new Map<string, Promise<unknown>>();

export const readUserLanguage = (username: string): Language | null => {
  if (remembered.has(username)) return remembered.get(username)!;
  try {
    const saved = window.localStorage.getItem(keyFor(username));
    return saved === 'en' || saved === 'zh' ? saved : null;
  } catch { return null; }
};

const rememberLanguage = (username: string, language: Language): void => {
  remembered.set(username, language);
  try { window.localStorage.setItem(keyFor(username), language); } catch { /* Keep this session usable. */ }
};

/** Shared by the shell, including mobile routes that do not mount TopBar. */
export const useLanguagePreferenceSync = (user: SessionUser | null): void => {
  const username = user?.username;
  const profileLanguage = user?.language;
  useEffect(() => {
    if (!username) return;
    const apply = () => {
      const profile = profileLanguage === 'en' || profileLanguage === 'zh' ? profileLanguage : null;
      const language = readUserLanguage(username) ?? profile ?? readBrowserLanguage();
      if (i18n.language !== language) void i18n.changeLanguage(language);
    };
    apply();
    const synchronize = (event: StorageEvent) => {
      if (event.key !== keyFor(username)) return;
      if (event.newValue === 'en' || event.newValue === 'zh') remembered.set(username, event.newValue);
      else remembered.delete(username);
      apply();
    };
    window.addEventListener('storage', synchronize);
    return () => window.removeEventListener('storage', synchronize);
  }, [username, profileLanguage]);
};

export const useLanguagePreference = (
  user: SessionUser | null,
  token: string | null,
  onSelection: (language: Language) => void,
  onError: (error: unknown) => void
): ((language: Language) => void) => {
  const username = user?.username;
  useLanguagePreferenceSync(user);
  const currentSession = useRef({ username, token, onError });
  currentSession.current = { username, token, onError };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  return useCallback((language: Language) => {
    if (username) rememberLanguage(username, language);
    setLanguage(language);
    onSelection(language);
    if (!username || !token) return;
    // Serialize writes, including across remounts, so an older response cannot
    // leave the server with an older choice. Responses never change the UI.
    const previous = saves.get(username) ?? Promise.resolve();
    const pending = previous.catch(() => undefined).then(() => updateUserPreferences(token, { language }));
    saves.set(username, pending);
    void pending.catch((error: unknown) => {
      const current = currentSession.current;
      if (mounted.current && current.username === username && current.token === token) current.onError(error);
    }).finally(() => {
      if (saves.get(username) === pending) saves.delete(username);
    });
  }, [username, token, onSelection]);
};
