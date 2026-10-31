import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

for (const language of ['en', 'zh']) {
  test(`BUG-499 actionable report explanations: ${language}`, () => {
    const locale = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${language}.json`, import.meta.url), 'utf8'));
    const combinations = locale.reports.combinations;
    const keys = ['REPORT_INSTRUMENT_EVIDENCE_MISSING', 'SCAN_SESSION_BOUNDS_INVALID'];
    for (const key of keys) {
      const text = combinations.reasons[key];
      assert.equal(typeof text, 'string');
      assert.ok(text.length > 30);
      assert.ok(!text.includes(key));
      assert.notEqual(text, combinations.reasonUnavailable);
      assert.equal(/[\u4e00-\u9fff]/u.test(text), language === 'zh');
    }
    assert.notEqual(combinations.reasons[keys[0]], combinations.reasons[keys[1]]);
  });
}
