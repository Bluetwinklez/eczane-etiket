const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const kok = join(__dirname, '..', '..');
const oku = (yol) => readFileSync(join(kok, yol), 'utf8');

let sunucu;
let admin;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('fiyati 0 veya bos urun sunucuda satilamaz ve onizlemede reddedilir', async () => {
  const sifirRes = await admin.post('/api/ilaclar', {
    ad: 'Deneme Fiyatsiz Urun 1',
    satis_fiyati: 0,
    stok: 5
  });
  assert.equal(sifirRes.status, 201, JSON.stringify(sifirRes.data));
  const sifirId = sifirRes.data.id;

  const onizleme = await kasiyer.post('/api/satislar/onizleme', {
    kalemler: [{ ilac_id: sifirId, adet: 1 }]
  });
  assert.equal(onizleme.status, 400);
  assert.match(onizleme.data.error, /Satış fiyatı/i);

  const satis = await kasiyer.post('/api/satislar', {
    kalemler: [{ ilac_id: sifirId, adet: 1 }]
  });
  assert.equal(satis.status, 400);
  assert.match(satis.data.error, /Satış fiyatı/i);

  const stokSonra = (await admin.get(`/api/ilaclar/${sifirId}`)).data.stok;
  assert.equal(stokSonra, 5);

  // Veritabaninda satis_fiyati NULL olamaz (NOT NULL) ve negatif fiyatli kayit da reddedilmeli
  assert.throws(() => {
    db.prepare('INSERT INTO ilaclar (ad, satis_fiyati) VALUES (?, NULL)').run('Deneme Bos Fiyat Urun');
  }, /NOT NULL/);
  const negatifId = Number(
    db.prepare('INSERT INTO ilaclar (ad, satis_fiyati) VALUES (?, -5)').run('Deneme Negatif Fiyat Urun').lastInsertRowid
  );
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 3)').run(negatifId);
  const negatifSatis = await kasiyer.post('/api/satislar', {
    kalemler: [{ ilac_id: negatifId, adet: 1 }]
  });
  assert.equal(negatifSatis.status, 400);
  assert.match(negatifSatis.data.error, /Satış fiyatı/i);

  // Pozitif fiyatli urun normal satilmaya devam eder
  const normal = await kasiyer.post('/api/satislar', {
    kalemler: [{ ilac_id: 1, adet: 1 }]
  });
  assert.equal(normal.status, 201);
});

test('kasiyer indirim siniri sunucuda korunur ve istemcide sessizce kirpilmaz', async () => {
  const red = await kasiyer.post('/api/satislar', {
    kalemler: [{ ilac_id: 1, adet: 1 }],
    indirim_yuzdesi: 25
  });
  assert.equal(red.status, 403);
  assert.match(red.data.error, /%10/);

  const satisJs = oku('web/public/js/views/satis.js');
  assert.doesNotMatch(satisJs, /Math\.min\(ust,/);
  assert.match(satisJs, /indirim-hatali/);
  assert.match(satisJs, /id="pos-indirim-uyari"/);
  assert.match(satisJs, /Bu rol için en çok %\$\{[^}]+\} indirim/);
  assert.match(satisJs, /if \(indirimDurumu\.asim\)/);
  assert.match(satisJs, /Satış fiyatı tanımlı değil/);
});

test('POS tahsilat paneli ve mobil arama tablosu CSS kurallari duzeltildi', () => {
  const pro = oku('web/public/css/eczam-pro.css');
  const satisBolumu = pro.split('7. HIZLI SATIŞ / KASA EKRANI')[1] || '';
  assert.ok(satisBolumu.length > 0);
  assert.match(satisBolumu, /\.odeme-panel\s*\{[^}]*max-height:\s*calc\(/s);
  assert.match(satisBolumu, /\.odeme-govde\s*\{[^}]*overflow-y:\s*auto/s);
  assert.match(satisBolumu, /\.odeme-alt\s*\{[^}]*flex-shrink:\s*0/s);
  assert.match(satisBolumu, /\.satis-arama-tablo\s*\{[^}]*display:\s*table[^}]*width:\s*100%/s);
  assert.match(satisBolumu, /\.satis-arama-tablo #arama-tbody td:nth-child\(2\):not\(\[colspan\]\)\s*\{\s*display:\s*table-cell;/s);
  assert.equal(/#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b|\brgba?\s*\(/i.test(satisBolumu), false);
});

test('kasa kapanisinda fark varsa onay penceresi istenir', () => {
  const kasaJs = oku('web/public/js/views/kasaKapanisi.js');
  assert.match(kasaJs, /tahminiFark !== 0/);
  assert.match(kasaJs, /UI\.onay\(/);
  assert.match(kasaJs, /onayMetni:\s*'Kasayı kapat'/);
  assert.match(kasaJs, /tehlikeli:\s*false/);
});
