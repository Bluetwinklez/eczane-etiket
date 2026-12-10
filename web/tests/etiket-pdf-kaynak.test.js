const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

test('etiket PDF kaynagi: talimattan ayri bir ac veya tok emri olusturulmaz', () => {
  const kaynak = readFileSync(require.resolve('../../eczane_etiket/label_pdf.py'), 'utf8');
  // Serbest metindeki olumsuzluk veya iki farkli vakit, tek sozcukle ozetlenemez.
  assert.doesNotMatch(kaynak, /_extract_food_badge\s*\(/);
  assert.match(kaynak, /instr = _vurgula_doz_zamani\(tr_upper\(entry\.instructions\)\)/);
});
