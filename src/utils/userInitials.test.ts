import assert from 'node:assert/strict';
import {userInitials} from './userInitials';

for (const [name, expected] of [
  ['ati-local-user', 'AU'], ['chen.yu', 'CY'], ['  ada lovelace ', 'AL'],
  ['alice', 'AL'], ['a', 'A'], ['张三丰', '张三'], ['张 三', '张三'],
  ['𠮷野家', '𠮷野'], ['e\u0301mile', 'ÉM'], ['ßß', 'SS'], ['', ''], ['---', '']
]) {
  assert.equal(userInitials(name), expected);
  assert(Array.from(userInitials(name)).length <= 2);
}
