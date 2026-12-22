// Iade fisi, veresiye ekstresi ve cari mutabakat yazisi: tutarlar ekranlarla kurusuna kadar ayni.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let s, admin, eczaci, kasiyer;
const tamam = (r, kod = 200) => (assert.equal(r.status, kod, JSON.stringify(r.data)), r.data);
before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  eczaci = await girisliIstemci(s.base, 'eczaci');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
});
after(() => s.kapat());

test('iade fişi verisi: kalemler, eczane başlığı, müşteriye dönen tutar ve yetki', async () => {
  const satis = tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }] }), 201);
  const iade = tamam(await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet: 1 }], neden: 'Deneme' }), 201);
  const f = tamam(await eczaci.get(`/api/iadeler/fis/${iade.id}`));
  assert.equal(f.satis_id, satis.id);
  assert.equal(f.toplam_tutar, iade.toplam_tutar);
  assert.equal(f.musteriye_odenen, iade.toplam_tutar);
  assert.equal(f.satis_iptali, 0);
  assert.ok(f.sube_adi);
  assert.deepEqual(f.kalemler.map((k) => [k.adet, k.tutar]), [[1, iade.toplam_tutar]]);
  assert.equal((await kasiyer.get(`/api/iadeler/fis/${iade.id}`)).status, 403);
  assert.equal((await admin.get('/api/iadeler/fis/999999')).status, 404);
});

test('veresiye ekstresi: açılış + hareketler = kapanış; bugüne kadarki kapanış ekrandaki borçla aynı', async () => {
  const m = tamam(await admin.post('/api/musteriler', { ad_soyad: '<b>Deneme</b> Müşteri', tc_no: '10000000146' }), 201).id;
  const ekle = (tip, tutar, tarih) => db.prepare('INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama, tarih) VALUES (?, 1, ?, ?, ?, ?)').run(m, tip, tutar, 'Deneme', tarih);
  ekle('borc', 100.1, '2026-01-10 10:00:00');
  ekle('tahsilat', 0.3, '2026-01-31 20:59:00'); // yerel 31 Ocak 23:59
  ekle('borc', 50.2, '2026-01-31 21:01:00'); // yerel 1 Subat 00:01
  ekle('iade', 10.07, '2026-02-10 10:00:00');
  ekle('tahsilat', 40.03, '2026-03-05 10:00:00');
  const yol = `/api/veresiye/${m}/ekstre`;
  const subat = tamam(await admin.get(`${yol}?baslangic=2026-02-01&bitis=2026-02-28`));
  assert.equal(subat.acilis_bakiyesi, 99.8);
  assert.equal(subat.toplam_borc, 50.2);
  assert.equal(subat.toplam_alacak, 10.07);
  assert.equal(subat.kapanis_bakiyesi, 139.93);
  assert.deepEqual(subat.hareketler.map((h) => h.bakiye), [150, 139.93]);
  const tum = tamam(await admin.get(`${yol}?baslangic=2026-01-01`));
  const ekran = tamam(await admin.get(`/api/veresiye/${m}`));
  assert.equal(tum.acilis_bakiyesi, 0);
  assert.equal(tum.kapanis_bakiyesi, ekran.bakiye);
  assert.deepEqual(tum.hareketler.map((h) => h.bakiye).reverse(), ekran.hareketler.map((h) => h.bakiye));
  const bos = tamam(await admin.get(`${yol}?baslangic=2025-01-01&bitis=2025-12-31`));
  assert.deepEqual([bos.acilis_bakiyesi, bos.kapanis_bakiyesi, bos.hareketler.length], [0, 0, 0]);

  for (const q of ['baslangic=2026-02-30', 'baslangic=2026-03-01&bitis=2026-02-01', 'bicim=exe', 'baslangic=a&baslangic=b']) assert.equal((await admin.get(`${yol}?${q}`)).status, 400, q);
  assert.equal((await admin.get('/api/veresiye/999999/ekstre')).status, 404);
  assert.equal((await fetch(s.base + yol)).status, 401);

  const cerez = { headers: { Cookie: admin.cerez() } };
  const html = await fetch(`${s.base}${yol}?baslangic=2026-02-01&bitis=2026-02-28&bicim=yazdir`, cerez);
  assert.match(html.headers.get('content-security-policy'), /default-src 'none'/);
  const metin = await html.text();
  assert.match(metin, /139,93 TL/);
  assert.match(metin, /mali belge değildir/);
  assert.doesNotMatch(metin, /<b>Deneme|10000000146/, 'ad kaçışlı, TC kimlik no yok');
  const pdf = Buffer.from(await (await fetch(`${s.base}${yol}?bicim=pdf`, cerez)).arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  const xlsx = await fetch(`${s.base}${yol}?bicim=xlsx`, cerez);
  assert.match(xlsx.headers.get('content-disposition'), /veresiye-ekstresi-\d+-.*\.xlsx/);
  assert.equal(Buffer.from(await xlsx.arrayBuffer()).subarray(0, 2).toString(), 'PK');
});

test('mutabakat yazısı: para birimi başına bakiye cari ekranla aynı; yetki, tarih ve şube sınırı', async () => {
  const t = tamam(await admin.post('/api/tedarikciler', { firma_adi: 'Deneme Depo' }), 201).id;
  const yol = `/api/tedarikciler/${t}/mutabakat`;
  assert.deepEqual(tamam(await admin.get(yol)).bakiyeler.map((b) => [b.para_birimi, b.bakiye, b.yon]), [['TRY', 0, 'kapali']]);
  const yil = yerelGun().slice(0, 4);
  const h = db.prepare('INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_tarihi) VALUES (?, ?, ?, ?, ?)');
  h.run(t, 1, 'fatura', 1000.1, `${yil - 1}-12-31`);
  h.run(t, 1, 'fatura', 200.25, `${yil}-01-01`);
  h.run(t, 1, 'odeme', 700.35, yerelGun());
  const baska = db.prepare('SELECT id FROM subeler WHERE id <> 1 LIMIT 1').get()?.id;
  if (baska) h.run(t, baska, 'fatura', 5000, yerelGun());
  // Avro faturaya bagli hareket ayri satirda gosterilir
  const euro = Number(h.run(t, 1, 'odeme', 12.5, yerelGun()).lastInsertRowid);
  db.prepare("INSERT INTO faturalar (sube_id, kaynak, fatura_no, para_birimi, tedarikci_hareket_id) VALUES (1, 'elle', 'DNM-EUR', 'EUR', ?)").run(euro);
  const m = tamam(await eczaci.get(yol));
  const tl = m.bakiyeler.find((b) => b.para_birimi === 'TRY');
  assert.deepEqual([tl.acilis, tl.yeni_borc, tl.odeme, tl.bakiye, tl.yon], [1000.1, 200.25, 700.35, 500, 'eczane_borclu']);
  assert.equal(tl.bakiye, tamam(await admin.get(`/api/tedarikciler/${t}/cari`)).bakiye);
  const eur = m.bakiyeler.find((b) => b.para_birimi === 'EUR');
  assert.deepEqual([eur.bakiye, eur.yon], [-12.5, 'eczane_alacakli']);
  // Secilen gun sonrasi hareketler yaziya girmez
  assert.equal(tamam(await admin.get(`${yol}?tarih=${yil - 1}-12-31`)).bakiyeler[0].bakiye, 1000.1);
  assert.equal((await admin.get(`${yol}?tarih=${yerelGun(1)}`)).status, 400);
  assert.equal((await admin.get(`${yol}?tarih=2026-13-01`)).status, 400);
  assert.equal((await kasiyer.get(yol)).status, 403);
  assert.equal((await admin.get('/api/tedarikciler/999999/mutabakat')).status, 404);
});
