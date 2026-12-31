// Otomatik stok seçimi bilgisayarda hatırlanır; otomatik onayda yükleyen kişi onaylayan gibi gösterilmez.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const kaynak = readFileSync(require.resolve('../public/js/views/faturalar.js'), 'utf8');
const esc = (d) => String(d ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function yukle(localStorage) {
  const Views = {};
  const module = { exports: {} };
  runInNewContext(kaynak, { module, Views, localStorage, UI: { esc, bugun: () => '2026-12-30' } });
  return { view: Views.faturalar, ...module.exports };
}

test('kayıt yokken otomatik stok kapalı, elle onay kutusu açıktır; kayıt varsa o geçerlidir', () => {
  const bos = yukle({ getItem: () => null }).view;
  assert.deepEqual([bos.stokSec, bos.onayStokSec], [false, true]);
  const acik = yukle({ getItem: (k) => ({ 'eczam:fatura-otomatik-stok': '1', 'eczam:fatura-onay-stok': '0' })[k] ?? null }).view;
  assert.deepEqual([acik.stokSec, acik.onayStokSec], [true, false]);
});

test('depolama kapalıysa ya da kayıt bozuksa varsayılan kullanılır', () => {
  const hatali = yukle({ getItem() { throw new Error('depolama kapalı'); } }).view;
  assert.deepEqual([hatali.stokSec, hatali.onayStokSec], [false, true]);
  const bozuk = yukle({ getItem: () => 'evet' }).view;
  assert.deepEqual([bozuk.stokSec, bozuk.onayStokSec], [false, true]);
});

test('otomatik onayda yükleyen, elle onayda onaylayan yazar', () => {
  const { onaylayanMetni } = yukle({ getItem: () => null });
  assert.equal(onaylayanMetni({ otomatik: true, kullanici: 'Deneme Kişi' }), 'Otomatik onaylandı (yükleyen: Deneme Kişi)');
  assert.equal(onaylayanMetni({ kullanici: '<b>Deneme</b>' }), 'Onaylayan: &lt;b&gt;Deneme&lt;/b&gt;');
});
