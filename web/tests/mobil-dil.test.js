const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const kaynak = fs.readFileSync(path.join(__dirname, '..', 'public', 'mobil', 'mobil-dil.js'), 'utf8');

function yukle(dilKodu, depo = dilKodu ? { 'eczanem:dil': dilKodu } : {}) {
  const pencere = {
    navigator: { language: 'tr-TR' },
    localStorage: { getItem: (k) => (k in depo ? depo[k] : null), setItem: (k, v) => (depo[k] = v) },
    document: { documentElement: {}, body: null, addEventListener() {} },
    location: { reload() {} },
    MutationObserver: class { observe() {} },
    confirm: () => true, prompt: () => '', alert() {}
  };
  pencere.window = pencere;
  vm.runInNewContext(kaynak, pencere);
  return pencere;
}

test('dil seçimi: kayıtlı dil, yoksa Türkçe', () => {
  assert.equal(yukle().EczamDil.dil, 'tr');
  assert.equal(yukle('en').EczamDil.dil, 'en');
  assert.equal(yukle('en').EczamDil.yerel, 'en-US');
  assert.equal(yukle('tr').EczamDil.yerel, 'tr-TR');
  const yabanci = (() => {
    const p = { navigator: { language: 'de-DE' }, localStorage: { getItem: () => null, setItem() {} }, document: { documentElement: {}, body: null, addEventListener() {} }, location: {}, MutationObserver: class { observe() {} }, confirm() {}, prompt() {}, alert() {} };
    p.window = p;
    vm.runInNewContext(kaynak, p);
    return p.EczamDil.dil;
  })();
  assert.equal(yabanci, 'tr', 'web ve telefon aynı dilde açılır');
});

test('aynı tarayıcıdaki web ve telefon dil ayarını paylaşır', () => {
  const depo = { 'eczanem:dil': 'en' };
  const web = fs.readFileSync(path.join(__dirname, '../public/js/web-dil.js'), 'utf8');
  const pencere = yukle(null, depo);
  vm.runInNewContext(web + '\nglobalThis.webDil = WebDil;', pencere);
  assert.equal(pencere.webDil.dil, 'en');
  pencere.webDil.ayarla('tr');
  assert.equal(yukle(null, depo).EczamDil.dil, 'tr');
  pencere.EczamDil.ayarla('en');
  assert.equal(depo['eczam:web:dil'], 'en');
});

test('Türkçe modda metinler değişmez', () => {
  const { t } = yukle('tr').EczamDil;
  assert.equal(t('Satışı tamamla'), 'Satışı tamamla');
});

test('İngilizce: sözlük, kurallar ve " · " ile birleşik metinler çevrilir', () => {
  const { t } = yukle('en').EczamDil;
  assert.equal(t('Satışı tamamla'), 'Complete sale');
  assert.equal(t('Merhaba Ayşe!'), 'Hello Ayşe!');
  assert.equal(t('  Hızlı satış  '), '  Quick sale  ', 'boşluklar korunur');
  assert.equal(t('Stok 9 · günde ~22.6 · önerilen sipariş 669'), 'Stock 9 · ~22.6/day · suggested order 669');
  assert.equal(t('Parti P-2308 · 8 adet · SKT 01.10.2026'), 'Batch P-2308 · 8 pcs · Exp 01.10.2026');
  assert.equal(t('+7.816,80 TL fazla, dünden'), '+7.816,80 TL more than yesterday');
  assert.equal(t('−23 TL az, geçen ayın aynı gününden'), '−23 TL less than the same day last month');
  assert.equal(t('Çar: 47 TL'), 'Wed: 47 TL');
  assert.equal(t('Tahsil edildi. Kalan borç: 29,80 TL'), 'Collected. Remaining balance: 29,80 TL');
  assert.equal(t('Parol 500mg 20 Tablet'), 'Parol 500mg 20 Tablet', 'ürün adları çevrilmez');
  assert.equal(t('Ayşe Yılmaz'), 'Ayşe Yılmaz', 'müşteri adları çevrilmez');
});

test('sunucunun bildirim merkezi metinleri çevrilir', () => {
  const { t } = yukle('en').EczamDil;
  const sunucu = fs.readFileSync(path.join(__dirname, '..', 'server', 'routes', 'bildirimMerkezi.js'), 'utf8');
  const metinler = [...sunucu.matchAll(/(?:baslik|aciklama):\s*(?:'([^']*)'|"([^"]*)")/g)].map((m) => m[1] || m[2]);
  assert.ok(metinler.length >= 20);
  const eksik = metinler.filter((m) => t(m) === m);
  assert.deepEqual(eksik, [], 'Çevirisi eksik bildirim metinleri');
});

test('eski geri çağırma bildirimi ürün ve parti adını koruyarak çevrilir', () => {
  const { t } = yukle('en').EczamDil;
  assert.equal(t('Sentetik A (parti K1, 4 kutu), Sentetik B (parti K2, 1 kutu) ve 2 kayıt daha. Bu partiler artık satılamaz; işi biten kaydı kapatın'),
    'Sentetik A (batch K1, 4 boxes), Sentetik B (batch K2, 1 box) and 2 more records. These batches can no longer be sold; close the records that are finished');
});

test('sabah İTS bildirimi eski listenin yaşını da çevirir', () => {
  const { t } = yukle('en').EczamDil;
  const uyari = 'Kaydedilmiş İTS listesi 3 gün önce kaydedildi. Güncel karşılaştırma için listeyi yenileyin.';
  assert.equal(t(uyari), 'The saved ITS list was saved 3 days ago. Refresh the list for an up-to-date comparison.');
  assert.equal(t('2026-12-21: 2 yeni fark. Kaydedilmiş listeyle yerel karşılaştırma; canlı İTS sorgusu değildir. ' + uyari),
    '2026-12-21: 2 new differences. Local comparison with the saved list; this is not a live ITS query. The saved ITS list was saved 3 days ago. Refresh the list for an up-to-date comparison.');
});

test('sözlük tutarlı: boş değer yok, anahtar ile değer farklı (özel adlar hariç)', () => {
  const d = yukle('en').EczamDil;
  const aynilar = new Set(['Türkçe', 'English']);
  for (const [k, v] of Object.entries(d._sozluk)) {
    assert.ok(k.trim() && v.trim(), `boş: ${k}`);
    if (!aynilar.has(k)) assert.notEqual(k, v, `çevrilmemiş: ${k}`);
  }
});

test('mobil arayüz kaynaklarında yerel ayar sabit değil ve dil dosyası önbellekte', () => {
  const kok = path.join(__dirname, '..', 'public', 'mobil');
  const cekirdek = fs.readFileSync(path.join(kok, 'mobil.js'), 'utf8');
  assert.match(cekirdek, /toLocaleString\(YEREL/);
  assert.ok(!/toLocaleString\('tr-TR'/.test(cekirdek), 'tutar/tarih biçimi dile göre olmalı');
  assert.match(fs.readFileSync(path.join(kok, 'sw.js'), 'utf8').match(/const KABUK = \[([\s\S]*?)\];/)[1], /mobil-dil\.js/);
  const html = fs.readFileSync(path.join(kok, 'index.html'), 'utf8');
  assert.ok(html.indexOf('mobil-dil.js') < html.indexOf('mobil-islemler.js'), 'dil dosyası ilk yüklenir');
});

test('muhasebe ekranı metinleri İngilizceye çevrilir', () => {
  const { t } = yukle('en').EczamDil;
  assert.equal(t('Net hasılat'), 'Net revenue');
  assert.equal(t('204 satış · 3 iade'), '204 sales · 3 refunds');
  assert.equal(t('Brüt kâr 1.200,00 TL · marj %32.45'), 'Gross profit 1.200,00 TL · margin 32.45%');
});
