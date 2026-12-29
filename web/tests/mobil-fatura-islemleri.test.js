'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const FI = require('../public/mobil/fatura-islemleri');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

const mobil = (ad) => fs.readFileSync(path.join(__dirname, '../public/mobil', ad), 'utf8');
const temel = { id: 5, durum: 'onaylandi', toplam: 100, mal_kabul_id: null, tedarikci_hareket_id: null, iptal_tarihi: null };

test('onaylı, stoksuz, carisiz faturada cariye işle ve iptal düğmeleri çıkar; geri alma çıkmaz', () => {
  const k = FI.islemler(temel, 'eczaci').map((o) => o.k);
  assert.deepEqual(k, ['cari', 'iptal']);
});

test('stoğa alınmış faturada geri alma çıkar, iptal çıkmaz; neden zorunlu', () => {
  const liste = FI.islemler({ ...temel, mal_kabul_id: 9 }, 'admin');
  assert.ok(liste.some((o) => o.k === 'geri-al' && o.gerekce && o.adres === '/api/faturalar/5/stok-girisini-geri-al'));
  assert.ok(!liste.some((o) => o.k === 'iptal'));
});

test('iptal edilmiş fatura ve okunan fatura işlem göstermez', () => {
  assert.deepEqual(FI.islemler({ ...temel, iptal_tarihi: '2026-01-01' }, 'admin'), []);
  assert.deepEqual(FI.islemler({ ...temel, durum: 'okunuyor' }, 'admin'), []);
});

test('kasiyer ve yetkisiz roller hiçbir fatura işlemi görmez', () => {
  for (const rol of ['kasiyer', 'teknisyen', undefined]) assert.deepEqual(FI.islemler(temel, rol), []);
});

test('teslim anahtarı sunucunun beklediği 32 onaltılık karakterdir ve her seferinde değişir', () => {
  const a = FI.teslimAnahtari();
  assert.match(a, /^[a-f0-9]{32}$/);
  assert.notEqual(a, FI.teslimAnahtari());
});

test('cari özeti bakiyeyi ve hareketleri kaçışlayarak çizer', () => {
  const esc = (v) => String(v).replace(/</g, '&lt;');
  const html = FI.cariOzeti({ tedarikci: { firma_adi: '<b>Depo</b>' }, bakiye: 150.5,
    hareketler: [{ tip: 'fatura', tutar: 200, belge_no: 'A1', belge_tarihi: '2026-01-02', vade_tarihi: '2026-02-01' }, { tip: 'odeme', tutar: 50 }] },
  { esc, para: (n) => `${n} TL`, tarih: (t) => t });
  assert.match(html, /&lt;b>Depo/);
  assert.match(html, /Borcunuz/);
  assert.match(html, /150.5 TL/);
  assert.match(html, /−50 TL/);
});

test('cari özetinde borcu azaltan iade ve ters kayıt eksi, borcu artıran geri alma eksisiz görünür', () => {
  const cizim = (h) => FI.cariOzeti({ bakiye: 0, hareketler: [h] }, { esc: String, para: (n) => `${n} TL`, tarih: () => '' })
    .match(/<b>(.*?)<\/b>[\s\S]*<strong>(.*?)<\/strong>/).slice(1);
  assert.deepEqual([
    { tip: 'odeme', odeme_sekli: 'iade', hareket_turu: 'iade', tutar: 40 },
    { tip: 'fatura', hareket_turu: 'yeni_borc', tutar: -200, ters_hareket_id: 5 },
    { tip: 'fatura', hareket_turu: 'yeni_borc', tutar: 40, ters_hareket_id: 6 },
    { tip: 'odeme', hareket_turu: 'odeme', tutar: -50, ters_odeme_id: 7 },
    { tip: 'fatura', hareket_turu: 'duzeltme', tutar: 30 },
    { tip: 'fatura', hareket_turu: 'yeni_borc', tutar: 200 }
  ].map(cizim), [['İade', '−40 TL'], ['Ters kayıt', '−200 TL'], ['Ters kayıt', '40 TL'], ['Ödeme geri alma', '50 TL'], ['Düzeltme', '30 TL'], ['Fatura', '200 TL']]);
});

test('mobil fatura ayrıntısı işlemleri, onay penceresini ve teslim anahtarını kullanır', () => {
  const js = mobil('mobil-islemler.js');
  assert.match(js, /FaturaIslemleri\.islemler\(veri, oturum\.kullanici\?\.rol\)/);
  assert.match(js, /teslim_istek_anahtari: teslimIstekAnahtari/);
  assert.match(js, /ft-islem-onay/);
  assert.match(js, /'depo-cari': depoCariEkrani/);
  assert.match(js, /function depoCariEkrani[\s\S]{0,200}!yonetici\(\)/);
  assert.match(mobil('index.html'), /fatura-islemleri\.js/);
  assert.match(mobil('sw.js'), /fatura-islemleri\.js/);
  assert.match(mobil('mobil.js'), /k: 'depo-cari'[^}]*yetkili: true/);
});

test('mobil işlem düğmeleri 44px dokunma hedefi ve güvenli alan kullanır', () => {
  const css = mobil('mobil.css');
  assert.match(css, /\.ft-kalem-islem-alan \.hap \{[^}]*min-height: 44px/);
  assert.match(css, /\.ft-islem-onay \{[^}]*safe-area-inset-bottom/);
});

test('kasiyer sunucuda da fatura işlemlerine ve depo carisine erişemez; yönetici aynı istekle erişir', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await kasiyer.post('/api/faturalar/1/iptal', { gerekce: 'deneme' })).status, 403);
  assert.equal((await kasiyer.post('/api/faturalar/1/stok-girisini-geri-al', { gerekce: 'deneme' })).status, 403);
  assert.equal((await kasiyer.post('/api/faturalar/1/tedarikci-hesabina-isle', {})).status, 403);
  assert.equal((await kasiyer.get('/api/tedarikciler/1/cari')).status, 403);
  const admin = await girisliIstemci(s.base, 'admin');
  assert.notEqual((await admin.get('/api/tedarikciler/1/cari')).status, 403);
});
