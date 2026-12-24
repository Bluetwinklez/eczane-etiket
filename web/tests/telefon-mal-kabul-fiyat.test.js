const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const kaynak = fs.readFileSync(require.resolve('../public/mobil/mobil-islemler.js'), 'utf8');
const SayiOku = require('../public/mobil/sayi-oku.js');

test('telefon mal kabulü: bilinmeyen alış fiyatı boş kalır, yalnız Bedelsiz seçilince 0 olur', () => {
  const kod = kaynak.slice(kaynak.indexOf('  const alisBilinir ='), kaynak.indexOf('  function kabulCiz('));
  const alis = vm.runInNewContext(kod + '\nkabulAlisi;', { window: { SayiOku } });
  const k = (alisFiyati, ek = {}) => ({ ilac: { id: 1, alis_fiyati: alisFiyati }, ...ek });
  assert.equal(alis(k(80)), 80);
  assert.equal(alis(k('12.5')), 12.5);
  for (const bos of [0, null, undefined, '', 'yok']) assert.equal(alis(k(bos)), null, String(bos));
  assert.equal(alis(k(0, { bedelsiz: true })), 0);
  assert.equal(alis(k(0, { alis: '1.250,50' })), 1250.5);
  for (const yanlis of ['', '0', '0,00', 'abc', '-5', '1,2,3']) assert.equal(alis(k(0, { alis: yanlis })), null, yanlis);
  assert.doesNotMatch(kaynak, /alis_fiyati: Number\(k\.ilac\.alis_fiyati\) \|\| 0/);
});
