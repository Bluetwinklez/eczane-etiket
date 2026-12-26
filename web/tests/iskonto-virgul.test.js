// Yüzdeler virgüllü yazılır (yalnız görünüm; değerler değişmez).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
process.env.ECZANEM_DB_PATH = ':memory:';
const { kalemGuveni } = require('../server/faturaOku');

test('alış fiyatı farkı uyarısında yüzde virgülle yazılır', () => {
  const k = { urun_adi: 'Sentetik', miktar: 1, barkod: '9900100000005', ilac_id: 1, alis_degisim: -23.61 };
  const metin = kalemGuveni(k).uyari_bayraklari.find((b) => b.kod === 'fiyat_farki').metin;
  assert.equal(metin, 'Alış fiyatı katalogdakinden %23,61 farklı');
});

test('telefonda taslak karşılaştırmasında iskonto yüzdesi virgülle görünür', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/mobil/fatura-kalem-kart.js'), 'utf8'), { window });
  const html = window.FaturaKalemKart.revizyonKalemleri([{ urun_adi: 'Sentetik', iskonto_orani: 3.23 }], (s) => String(s));
  assert.match(html, /<dd>3,23<\/dd>/);
});
