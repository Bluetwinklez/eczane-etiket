const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const kaynak = readFileSync(require.resolve('../public/js/views/satis.js'), 'utf8');
function ortam(toplam = '0.30', alinan = '0.40') {
  const alanlar = {
    'pos-odeme': { value: 'nakit' },
    'pos-nakit': {},
    'pos-nakit-alinan': { value: alinan },
    'pos-para-ustu': { set innerHTML(_) { assert.fail('Para üstü metin olarak yazılmalı'); } },
    'pos-doviz-cins': { value: '' },
    'pos-indirim': { value: '0', max: '10' }
  };
  const Views = {};
  runInNewContext(kaynak.replace('Views.satis = view;', `Views.satis = {
    paraOlcekle, paraUstuGuncelle, indirimDurumuOku,
    hazirla(toplam, kurlar) { sonToplam = toplam; dovizKurlari = kurlar; }
  };`), {
    Views, window: {}, document: { getElementById: id => alanlar[id] },
    UI: { tl: tutar => new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(tutar) + ' TL' }
  });
  Views.satis.hazirla(toplam, {});
  return { ...Views.satis, alanlar };
}

test('ondalık para metni kuruşa tam yuvarlanır', () => {
  const { paraOlcekle } = ortam();
  for (const [ham, beklenen] of [['1.005', 101n], ['-1.005', -101n], ['0.29', 29n], ['1e-2', 1n], ['1234.56', 123456n]]) {
    assert.equal(paraOlcekle(ham), beklenen);
  }
  for (const ham of ['NaN', 'Infinity', '1e999', '<img>', '', null]) assert.equal(paraOlcekle(ham), 0n);
});

test('nakit para üstü ve eksik tutar kuruş farkını korur', () => {
  const o = ortam();
  o.paraUstuGuncelle();
  assert.equal(o.alanlar['pos-para-ustu'].textContent, 'Para üstü: 0,10 TL');
  o.alanlar['pos-nakit-alinan'].value = '0.29';
  o.paraUstuGuncelle();
  assert.equal(o.alanlar['pos-para-ustu'].textContent, 'Eksik: 0,01 TL');
  assert.equal(o.alanlar['pos-para-ustu'].className, 'para-ustu para-ustu--eksik');
});

test('tam tutarda para üstü sıfırdır, boş ve geçersiz giriş temizlenir', () => {
  const o = ortam('0.30', '0.30');
  o.paraUstuGuncelle();
  assert.equal(o.alanlar['pos-para-ustu'].textContent, 'Para üstü: 0,00 TL');
  for (const ham of ['', '-1', 'NaN', '0']) {
    o.alanlar['pos-nakit-alinan'].value = ham;
    o.paraUstuGuncelle();
    assert.equal(o.alanlar['pos-para-ustu'].textContent, '');
  }
});

test('döviz bilgisi HTML olarak yorumlanmaz, kuruş hesabı korunur', () => {
  const o = ortam();
  const cins = '<img src=x onerror=alert(1)>';
  o.hazirla('0.30', { [cins]: { kur: 1 } }); // Sentetik birim dönüşümü.
  o.alanlar['pos-doviz-cins'].value = cins;
  o.paraUstuGuncelle();
  assert.ok(o.alanlar['pos-para-ustu'].textContent.includes(cins));
  assert.ok(o.alanlar['pos-para-ustu'].textContent.endsWith('Para üstü: 0,10 TL'));
});

test('nakit paneli diğer ödeme tiplerinde kapalıdır', () => {
  const o = ortam();
  for (const tip of ['kredi_karti', 'karma', 'sgk', 'veresiye']) {
    o.alanlar['pos-odeme'].value = tip;
    o.paraUstuGuncelle();
    assert.equal(o.alanlar['pos-nakit'].hidden, true);
  }
});

test('nakde dönülünce alınan tutar korunur ve güncel toplamdan para üstü hesaplanır', () => {
  const o = ortam('35.50', '50'); // Mevcut sentetik satış örneği.
  o.paraUstuGuncelle();
  assert.equal(o.alanlar['pos-para-ustu'].textContent, 'Para üstü: 14,50 TL');
  o.alanlar['pos-odeme'].value = 'kredi_karti';
  o.paraUstuGuncelle();
  assert.equal(o.alanlar['pos-nakit'].hidden, true);
  o.alanlar['pos-odeme'].value = 'nakit';
  o.hazirla('0.30', {});
  o.paraUstuGuncelle();
  assert.equal(o.alanlar['pos-nakit'].hidden, false);
  assert.equal(o.alanlar['pos-nakit-alinan'].value, '50');
  assert.equal(o.alanlar['pos-para-ustu'].textContent, 'Para üstü: 49,70 TL');
});

test('sepet sıfırlanınca toplamın yanındaki nakit paneli kapanır', () => {
  const o = ortam('0.30', '0.40');
  o.paraUstuGuncelle();
  assert.equal(o.alanlar['pos-nakit'].hidden, false);
  o.hazirla(0, {});
  o.paraUstuGuncelle();
  assert.equal(o.alanlar['pos-nakit'].hidden, true);
});

test('kayıtlı indirim sınırını aşan değer tespit edilir', () => {
  const o = ortam();
  o.alanlar['pos-indirim'].value = '11';
  assert.equal(o.indirimDurumuOku().asim, true);
  o.alanlar['pos-indirim'].value = '10';
  assert.equal(o.indirimDurumuOku().asim, false);
});
