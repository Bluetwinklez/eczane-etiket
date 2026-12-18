const test = require('node:test');
const assert = require('node:assert/strict');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { qrCoz } = require('../server/faturaOku');
const oku = metin => metindenFaturaCoz('ÖRNEK ECZA DEPOSU\nFatura No: TST2026000000012\n' + metin);

test('OCR ve PDF toplamında boşluklu binlik grupları, TL ve ASCII etiketler', () => {
  for (const metin of ['Ödenecek Tutar 1 235,95 TL', 'ODENECEK TUTAR: 1\u202f235,95 TRY', 'ÖDENECEK TUTAR\n₺1 235,95']) {
    assert.equal(oku(metin).baslik.toplam, 1235.95);
  }
  assert.equal(oku('Genel Toplam: 1 201 235,95 TL').baslik.toplam, 1201235.95);
  assert.equal(oku('Genel Toplam 0,00').baslik.toplam, 0);
  assert.equal(oku('Hesaplanan KDV % 10').baslik.kdv, null);
  assert.equal(oku('Hesaplanan KDV % 10 125,50 TL').baslik.kdv, 125.5);
});

test('Ödenecek tutar vergi dahil tutardan önce gelir, döviz notu para birimini değiştirmez', () => {
  const a = oku('Kur USD 45,00\nVergiler Dahil Toplam Tutar: 120,00 TL\nÖdenecek Tutar: 115,00 TL');
  assert.equal(a.baslik.toplam, 115);
  assert.equal(a.baslik.para_birimi, 'TRY');
  assert.match(a.kaynak.baslik.toplam.satir.metin, /Ödenecek/);
  assert.equal(oku('Ödenecek Tutar: 0,00 EUR\nGenel Toplam: 110 TL').baslik.toplam, 0);
  assert.equal(oku('Genel Toplam: 90,00 TL Ödenecek Tutar: 85,00 TL').baslik.toplam, 85);
  assert.equal(oku('Toplam KDV 15,00 TL\nÖdenecek Tutar: 115,00 EUR').baslik.para_birimi, 'EUR');
});

test('QR eksik KDV değerini sıfır veya kısmi toplam olarak kullanmaz', () => {
  const qr = v => qrCoz(JSON.stringify({ no: 'TST2026000000012', ...v }));
  assert.equal(qr({ 'hesaplanankdv(10)': '10', 'hesaplanankdv(20)': null }).kdv, null);
  assert.equal(qr({ 'hesaplanankdv(10)': '0' }).kdv, 0);
  assert.equal(qr({ 'hesaplanankdv(10)': '10,25', 'hesaplanankdv(20)': 20 }).kdv, 30.25);
});
