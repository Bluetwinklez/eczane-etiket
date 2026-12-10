const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

test('etiket PDF kaynagi: yemek rozeti ve talimatin cizimi ayni metni kullanir', () => {
  const kaynak = readFileSync(require.resolve('../../eczane_etiket/label_pdf.py'), 'utf8');
  assert.doesNotMatch(kaynak, /_extract_food_badge\s*\(/);
  assert.match(kaynak, /rozet = ac_tok_rozeti\(entry\.instructions\)/);
  assert.match(kaynak, /instr = _vurgula_doz_zamani\(tr_upper\(entry\.instructions\)\)/);
});
