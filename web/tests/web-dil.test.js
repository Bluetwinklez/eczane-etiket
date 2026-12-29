const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const kod = (ad) => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', ad), 'utf8');
const ceviriKodu = kod('web-dil.js');

function arayuz(depo) {
  const document = { documentElement: { lang: '' } };
  let yenileme = 0;
  const sandbox = {
    document, window: {}, localStorage: depo,
    location: { reload: () => { yenileme++; } }
  };
  const sonuc = vm.runInNewContext(ceviriKodu + kod('ui.js') + '\n({ WebDil, UI })', sandbox);
  return { ...sonuc, document, yenileme: () => yenileme };
}

test('web sozlugu benzersiz anahtarlar icerir ve bilinmeyen metni korur', () => {
  const anahtarlar = [...ceviriKodu.matchAll(/^ {4}("(?:[^"\\]|\\.)*"):/gm)].map((m) => JSON.parse(m[1]));
  assert.ok(anahtarlar.length > 100);
  assert.equal(new Set(anahtarlar).size, anahtarlar.length);
  const { WebDil } = arayuz({ getItem: () => 'en' });
  assert.equal(WebDil.t('İlaç Kartı'), 'Medicine details');
  assert.equal(WebDil.t('Örnek eczane adı'), 'Örnek eczane adı');
  assert.equal(WebDil.t('constructor'), 'constructor');
});

test('dil tercihi saklanir, Turkce tarih ve para gorunumu korunur', () => {
  const ayarlar = new Map();
  const depo = { getItem: (ad) => ayarlar.get(ad), setItem: (ad, deger) => ayarlar.set(ad, deger) };
  const tr = arayuz(depo);
  assert.equal(tr.document.documentElement.lang, 'tr');
  assert.equal(tr.UI.tl(1234.5), '1.234,50 TL');
  // Turkce gosterim GG.AA.YYYY; ay donemi ve tarih olmayan metin oldugu gibi (kacislanarak) kalir
  assert.equal(tr.UI.tarih('2026-12-05'), '05.12.2026');
  assert.match(tr.UI.tarih('2026-12-05 09:07:00'), /^\d{2}\.12\.2026 \d{2}:07$/);
  assert.equal(tr.UI.tarih('2026-12-05 09:07:00').length, 16, 'tarih ilk 10, saat son 5 karakter');
  assert.equal(tr.UI.tarih('2026-12'), '2026-12');
  assert.equal(tr.UI.tarih('09:30'), '09:30');
  assert.equal(tr.UI.tarih(''), '-');
  assert.equal(tr.UI.tarih('<b>x</b>'), '&lt;b&gt;x&lt;/b&gt;');
  assert.equal(tr.WebDil.ayarla('en'), true);
  assert.equal(tr.yenileme(), 1);
  const en = arayuz(depo);
  assert.equal(en.document.documentElement.lang, 'en');
  assert.match(en.UI.tl(1234.5), /^TRY\s1,234\.50$/);
  assert.equal(en.UI.tarih('2026-12-05'), '5 Dec 2026');
  assert.equal(en.WebDil.ayarla('tr'), true);
  assert.equal(arayuz(depo).document.documentElement.lang, 'tr');
});

test('sayi iceren program yazilari kalipla cevrilir; urun adlari ve kullanici verisi degismez', () => {
  const { WebDil } = arayuz({ getItem: () => 'en' });
  for (const [tr, en] of [
    ['1 satış', '1 sale'], ['2 satış', '2 sales'], ['1.250 kutu', '1.250 boxes'], ['00:00 · TRY 20.00 · 1 satış', '00:00 · TRY 20.00 · 1 sale'],
    ['(0 kalem · 0 boxes)', '(0 items · 0 boxes)'], ['Stok 1 / Min 5', 'Stock 1 / Min 5'], ['Fiş #12', 'Receipt #12'],
    ['SKT (<30 gün):', 'Expiry (<30 days):'], ['632 kutu · Alış değeri TRY 33,960.00', '632 boxes · Purchase value TRY 33,960.00'],
    ['4 reçete · 1 hatalı · 0 incele · 3 bekliyor', '4 prescriptions · 1 with errors · 0 to review · 3 waiting'],
    ['2 ürün SKT riskli (TRY 3,080.00) · 16 ürün satmıyor', '2 products at expiry risk (TRY 3,080.00) · 16 products not selling']
  ]) assert.equal(WebDil.metin(tr), en, tr);
  for (const veri of ['Parol 500mg 20 Tablet', 'Deneme 5 Adet Kutu', 'Ayşe 2 · Sentetik Müşteri']) assert.equal(WebDil.metin(veri), veri);
  assert.equal(arayuz({ getItem: () => 'tr' }).WebDil.metin('1 satış'), '1 satış');
});

test('mesaj gönderim sonucu bildirimleri İngilizceye çevrilir', () => {
  const { WebDil } = arayuz({ getItem: () => 'en' });
  for (const [tr, en] of [
    ['3 müşteriye gönderildi', 'Sent to 3 customers'], ['0 mesaj gönderildi, 4 mesaj gönderilmedi', '0 messages sent, 4 messages not sent'],
    ['1 mesaj gönderildi, 1 mesaj gönderilmedi', '1 message sent, 1 message not sent'], ['Mesaj gönderildi', 'Message sent'],
    ['Mesaj gönderilmedi; yalnızca deneme olarak kaydedildi.', 'Message not sent; it was only recorded as a test.'], ['Mesaj gönderilemedi.', 'The message could not be sent.']
  ]) assert.equal(WebDil.metin(tr), en, tr);
});
