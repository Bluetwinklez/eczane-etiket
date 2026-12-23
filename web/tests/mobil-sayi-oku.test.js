const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { oku, yaz, alan } = require('../public/mobil/sayi-oku.js');

test('Türkçe binlik ve ondalık yazım okunur', () => {
  for (const [ham, beklenen] of [['1.000', 1000], ['1.250,50', 1250.5], ['1250,5', 1250.5], ['12.50', 12.5], ['1.000.000', 1000000],
    ['0', 0], ['40,10', 40.1], ['1500', 1500], ['0.5', 0.5], [' 1.000 TL ', 1000], ['1.000 ₺', 1000]]) assert.equal(oku(ham), beklenen, ham);
});

test('boş null; harf ve belirsiz yazım tahmin edilmez', () => {
  for (const ham of ['', '   ', null, undefined]) assert.equal(oku(ham), null);
  for (const ham of ['abc', '12abc', '1,000', '1,250.50', '0.500', '1.23.456', '1.000,', ',5', '1 000', '-5', '1e3', '12,345']) {
    assert.ok(Number.isNaN(oku(ham)), ham);
  }
});

test('basamak ve eksi seçenekleri: birim fiyat, adet', () => {
  assert.equal(oku('12,345', { basamak: 6 }), 12.345);
  assert.equal(oku('1.000', { basamak: 0 }), 1000);
  assert.ok(Number.isNaN(oku('2,5', { basamak: 0 })));
  assert.equal(oku('-1.250,50', { eksi: true }), -1250.5);
});

test('kayıtlı değer kutuya virgülle yazılır; dokunulmadıysa aynen okunur', () => {
  assert.equal(yaz(12.345), '12,345');
  assert.equal(yaz(1234.5), '1234,5');
  assert.equal(yaz(null), '');
  const girdi = (defaultValue, value = defaultValue) => ({ defaultValue, value, dataset: { sayi: '2' } });
  assert.equal(alan(girdi('12,345')), 12.345);
  assert.ok(Number.isNaN(alan(girdi('12,345', '12,346'))));
  assert.equal(alan(girdi('5', '1.000')), 1000);
});

test('okuyucu sayfada kullananlardan önce yüklenir ve çevrimdışı kabuktadır', () => {
  const mobil = (d) => fs.readFileSync(path.join(__dirname, '..', 'public', 'mobil', d), 'utf8');
  const html = mobil('index.html');
  assert.ok(html.indexOf('sayi-oku.js') > 0 && html.indexOf('sayi-oku.js') < html.indexOf('fatura-eslestirme.js'));
  assert.match(mobil('sw.js').match(/const KABUK = \[([\s\S]*?)\];/)[1], /sayi-oku\.js/);
});
