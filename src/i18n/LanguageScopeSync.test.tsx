import assert from 'node:assert/strict';
import {it} from 'node:test';
import {act,cleanup,renderHook} from '@testing-library/react';
import i18n from './index';
import {useLanguagePreferenceSync} from './useLanguagePreference';
import type {SessionUser} from '@services/authApi';

it('hydrates mobile locale without TopBar and follows only the same account across browser tabs', async () => {
  const original = i18n.language;
  const key = 'algotrader.language.user:mobile-language-fixture';
  const other = 'algotrader.language.user:another-language-fixture';
  const user:SessionUser = {username:'mobile-language-fixture',language:'zh',roles:[],expiresAt:'2099-01-01'};
  localStorage.setItem(key,'en');
  await i18n.changeLanguage('zh');
  const view = renderHook(({current})=>useLanguagePreferenceSync(current),{initialProps:{current:user as SessionUser|null}});
  try {
    assert.equal(i18n.language,'en','account selection wins over browser/global defaults without a desktop header');
    await act(async()=>window.dispatchEvent(new window.StorageEvent('storage',{key,newValue:'zh'})));
    assert.equal(i18n.language,'zh');
    await act(async()=>window.dispatchEvent(new window.StorageEvent('storage',{key,newValue:'en'})));
    assert.equal(i18n.language,'en','an already open mobile page follows the main page selection');
    localStorage.setItem(other,'zh');
    view.rerender({current:{...user,username:'another-language-fixture'}});
    assert.equal(i18n.language,'zh');
    await act(async()=>window.dispatchEvent(new window.StorageEvent('storage',{key,newValue:'en'})));
    assert.equal(i18n.language,'zh','another account cannot change this account language');
  } finally {cleanup();localStorage.removeItem(key);localStorage.removeItem(other);await i18n.changeLanguage(original);}
});
