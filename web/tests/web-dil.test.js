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
