const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { raporVerisi, pdfRapor } = require('../server/aylikRapor');
const { kilitAyarla } = require('../server/donemKilidi');
const { cariDonemi } = require('../server/cariDonem');

const BAS = '2026-08-01';
const BIT = '2026-08-31';
const DONEM = `baslangic=${BAS}&bitis=${BIT}`;

function tedarikci(ad) {
  return Number(db.prepare('INSERT INTO tedarikciler (firma_adi) VALUES (?)').run(ad).lastInsertRowid);
}

function hareket(tedarikciId, tip, tutar, gun, { sube = 1, sekil = null, kayit = '2026-09-10 12:00:00', kabul = null } = {}) {
  return Number(db.prepare(`INSERT INTO tedarikci_hareketleri
    (tedarikci_id, sube_id, tip, tutar, belge_tarihi, odeme_sekli, tarih, mal_kabul_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(tedarikciId, sube, tip, tutar, gun, sekil, kayit, kabul).lastInsertRowid);
}

function belge(toplam, { tip = 'alis', durum = 'onaylandi', para = 'TRY', hareketId = null, kabul = null } = {}) {
  return Number(db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, durum, tarih, belge_tipi, para_birimi, toplam, tedarikci_hareket_id, mal_kabul_id)
    VALUES (1, 'elle', ?, ?, ?, ?, ?, ?, ?)`).run(durum, BAS, tip, para, toplam, hareketId, kabul).lastInsertRowid);
}

async function istemci(t, rol = 'eczaci') {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  return girisliIstemci(s.base, rol);
}

test('TEST 6: aylık alış ve cari kapanış ortak özette ayrı hesaplanır', async (t) => {
  const a = tedarikci('Deneme Depo A');
  const b = tedarikci('Deneme Depo B');
  const kabul = Number(db.prepare(`INSERT INTO mal_kabulleri
    (sube_id, tedarikci_id, fatura_tarihi, toplam_tutar) VALUES (1, ?, ?, 12100)`).run(a, BAS).lastInsertRowid);
  hareket(a, 'fatura', 2000, '2026-07-31');
  hareket(a, 'fatura', 12100, BAS, { kabul });
  hareket(b, 'fatura', 6000, BAS);
  hareket(a, 'odeme', 360, BAS, { sekil: 'iade' });
  const fark = hareket(a, 'fatura', 110, BAS);
  hareket(a, 'odeme', 9000, BIT, { sekil: 'havale' });
  belge(12100, { kabul });
  belge(6000);
  belge(360, { tip: 'iade' });
  belge(110, { tip: 'fiyat_farki', hareketId: fark });
  belge(900, { durum: 'okundu' });

  const e = await istemci(t);
  const url = `/api/muhasebe/ozet?${DONEM}`;
  const ilk = await e.get(url);
  assert.equal(ilk.status, 200);
  assert.equal(ilk.data.kesinlesmis_alis.para_birimleri[0].toplam, 17850);
  const cari = ilk.data.cari_donem;
  const [tl] = cari.para_birimleri;
  assert.equal(tl.acilis_bakiyesi, 2000);
  assert.equal(tl.yeni_borc, 18100);
  assert.equal(tl.iade, 360);
  assert.equal(tl.duzeltme, 110);
  assert.equal(tl.odeme, 9000);
  assert.equal(tl.kapanis_bakiyesi, 10850);
  assert.deepEqual(cari.tedarikciler.map((s) => [s.tedarikci_id, s.kapanis_bakiyesi]), [[a, 4850], [b, 6000]]);

  hareket(a, 'odeme', 1000, '2026-09-01');
  assert.deepEqual((await e.get(url)).data.cari_donem, cari);
  const aylik = raporVerisi(1, '2026-08');
  assert.deepEqual(aylik.ozet.cari_donem, cari);
  const parcalar = [];
  for await (const parca of pdfRapor(aylik)) parcalar.push(parca);
  assert.equal(Buffer.concat(parcalar).subarray(0, 4).toString(), '%PDF');
  const csv = await e.get(url + '&format=csv');
  assert.match(csv.data, /Dönem sonu bakiyesi \(TRY\).*10850/);
});

test('şube, döviz, avans ve iade/düzeltme alacağı birbirine mahsup edilmez', async (t) => {
  const a = tedarikci('Deneme Depo Döviz');
  const b = tedarikci('Deneme Depo Alacak');
  const sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube')").run().lastInsertRowid);
  hareket(a, 'fatura', 30, BAS);
  hareket(a, 'odeme', 100, null, { kayit: '2026-07-31 22:00:00', sekil: 'nakit' });
  hareket(a, 'fatura', 500, BAS, { sube: sube2 });
  hareket(b, 'odeme', 20, BAS, { sekil: 'iade' });
  const fark = hareket(b, 'fatura', -10, BAS);
  belge(-10, { tip: 'fiyat_farki', hareketId: fark });
  const doviz = hareket(a, 'fatura', 150, BAS);
  belge(150, { tip: 'fiyat_farki', para: 'EUR', hareketId: doviz });
  const belirsiz = hareket(a, 'fatura', 99, BAS);
  belge(99, { tip: 'fiyat_farki', para: null, hareketId: belirsiz });

  const e = await istemci(t);
  const c = await e.get(`/api/tedarikciler/${a}/cari?${DONEM}&sube_id=${sube2}`);
  assert.equal(c.status, 200);
  assert.equal(c.data.cari_donem.sube_id, 1);
  const [eur, tl] = c.data.cari_donem.para_birimleri;
  assert.deepEqual([eur.para_birimi, eur.kapanis_borcu], ['EUR', 150]);
  assert.deepEqual([tl.para_birimi, tl.odeme, tl.kapanis_bakiyesi, tl.kapanis_avansi, tl.kapanis_alacagi],
    ['TRY', 100, -70, 70, 0]);
  assert.equal(c.data.bakiye, -70);
  assert.ok(c.data.cari_donem.kontrol_bekliyor);
  assert.deepEqual(c.data.cari_donem.haric.map((h) => [h.id, h.neden]), [[belirsiz, 'para_birimi']]);

  const { cari_donem: cari } = (await e.get(`/api/muhasebe/ozet?${DONEM}`)).data;
  const alacak = cari.tedarikciler.find((s) => s.tedarikci_id === b);
  assert.deepEqual([alacak.iade, alacak.duzeltme, alacak.odeme, alacak.kapanis_avansi, alacak.kapanis_alacagi],
    [20, -10, 0, 0, 30]);
  assert.equal(raporVerisi(sube2, '2026-08').ozet.cari_donem.para_birimleri[0].kapanis_bakiyesi, 500);
  assert.equal((await e.get(`/api/tedarikciler/${a}/cari?baslangic=2026-02-30`)).status, 400);
});

test('belge günü bulunmayan eski cari hareket yerel kayıt gününün dönem kilidine tabidir', async (t) => {
  const a = tedarikci('Deneme Depo Kilit');
  const id = hareket(a, 'odeme', 10, null, { kayit: '2026-07-31 22:00:00' });
  kilitAyarla(BAS);
  t.after(() => kilitAyarla(null));
  const e = await istemci(t, 'admin');
  assert.equal((await e.del(`/api/tedarikciler/hareketler/${id}`)).status, 409);
});

test('kapanmış hesap silinerek kilitli dönemin hareketleri kaldırılamaz', async (t) => {
  const a = tedarikci('Deneme Depo Kapanmış');
  hareket(a, 'fatura', 100, BAS);
  hareket(a, 'odeme', 100, BIT);
  kilitAyarla(BAS);
  t.after(() => kilitAyarla(null));
  const e = await istemci(t, 'admin');
  assert.equal((await e.del(`/api/tedarikciler/${a}`)).status, 409);
});

test('geri alınıp yeniden stoğa alınan fatura tek belge sayılır; ters kayıt fatura adedini düşürmez', () => {
  // Muhasebe özeti "Alış faturaları (n)" adedi: ters kayıt ve yeniden giriş ayrı satır ama tek belge
  const sube = Number(db.prepare('INSERT INTO subeler (ad) VALUES (?)').run('Deneme Şube Adet').lastInsertRowid);
  const a = tedarikci('Deneme Depo Adet');
  const ekle = (tutar, anahtar, ters = null) => Number(db.prepare(`INSERT INTO tedarikci_hareketleri
    (tedarikci_id, sube_id, tip, tutar, belge_tarihi, tarih, belge_anahtari, ters_hareket_id)
    VALUES (?, ?, 'fatura', ?, ?, ?, ?, ?)`).run(a, sube, tutar, BAS, BAS + ' 09:00:00', anahtar, ters).lastInsertRowid);
  const ilk = ekle(1000, 'belge:deneme-1');
  ekle(-1000, 'ters:deneme-1', ilk);
  ekle(1000, 'belge:deneme-1');
  ekle(500, 'belge:deneme-2');
  const [tl] = cariDonemi(sube, { bas: BAS, bit: BIT }).para_birimleri;
  assert.equal(tl.yeni_borc, 1500);
  assert.equal(tl.fatura_adedi, 2);
});
