const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { raporVerisi } = require('../server/aylikRapor');

const BAS = '2026-08-01';
const BIT = '2026-08-31';

function fatura({ sube = 1, no, tarih = BAS, vkn = null, durum = 'onaylandi', tip = 'alis', para = 'TRY',
  matrah = null, kdv = null, toplam, kalemler = [], kabul = null }) {
  const id = Number(db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, fatura_no, tarih, tedarikci_vkn, durum, belge_tipi, para_birimi,
     kdv_haric, kdv, toplam, mal_kabul_id, olusturma)
    VALUES (?, 'elle', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-08-10 12:00:00')`)
    .run(sube, no, tarih, vkn, durum, tip, para, matrah, kdv, toplam, kabul).lastInsertRowid);
  const yaz = db.prepare(`INSERT INTO fatura_kalemleri
    (fatura_id, sira, urun_adi, kdv_orani, tutar, kdv_tutari) VALUES (?, ?, ?, ?, ?, ?)`);
  for (const [i, [oran, net, vergi]] of kalemler.entries()) {
    yaz.run(id, i + 1, 'Deneme Urun ' + (i + 1), oran, net, vergi);
  }
  return id;
}

function malKabul({ sube = 1, no, tarih = BAS, tedarikci = null, toplam, faturaId = null }) {
  return Number(db.prepare(`INSERT INTO mal_kabulleri
    (sube_id, tedarikci_id, fatura_no, fatura_tarihi, toplam_tutar, fatura_id, tarih)
    VALUES (?, ?, ?, ?, ?, ?, '2026-08-10 12:00:00')`)
    .run(sube, tedarikci, no, tarih, toplam, faturaId).lastInsertRowid);
}

async function istemci(t) {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  return girisliIstemci(s.base, 'eczaci');
}

test('TEST 6: faturalar, muhasebe ve aylık rapor aynı kesinleşmiş alış tutarını kullanır', async (t) => {
  const e = await istemci(t);
  const kabul = malKabul({ no: 'Deneme A', toplam: 12100 });
  const a = fatura({ no: 'Deneme A', matrah: 11000, kdv: 1100, toplam: 12100, kalemler: [[10, 11000, 1100]], kabul });
  malKabul({ no: 'Deneme A kısmi kabul', toplam: 200, faturaId: a });
  fatura({ no: 'Deneme B', matrah: 5000, kdv: 1000, toplam: 6000, kalemler: [[20, 5000, 1000]] });
  fatura({ no: 'Deneme İade', tip: 'iade', matrah: 300, kdv: 60, toplam: 360, kalemler: [[20, 300, 60]] });
  fatura({ no: 'Deneme Artıran Fark', tip: 'fiyat_farki', matrah: 100, kdv: 10, toplam: 110, kalemler: [[10, 100, 10]] });
  db.prepare("UPDATE faturalar SET odeme_sekli = 'pesin' WHERE id = ?").run(a);
  const taslak = fatura({ no: 'Deneme Taslak', durum: 'okundu', matrah: 900, kdv: 0, toplam: 900 });
  const ted = db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Deneme Tedarikçi')").run().lastInsertRowid;
  const hareket = db.prepare(`INSERT INTO tedarikci_hareketleri
    (tedarikci_id, sube_id, tip, tutar, belge_tarihi, odeme_sekli) VALUES (?, 1, ?, ?, ?, ?)`);
  hareket.run(ted, 'fatura', 2000, '2026-07-31', null);
  hareket.run(ted, 'odeme', 9000, BAS, 'nakit');
  hareket.run(ted, 'odeme', 360, BAS, 'iade');
  hareket.run(ted, 'odeme', 1000, '2026-09-01', 'nakit');

  const liste = await e.get(`/api/faturalar/ozet?bas=${BAS}&bit=${BIT}`);
  assert.equal(liste.status, 200);
  assert.equal(liste.data.toplam, 18750);
  const kesin = liste.data.kesinlesmis_alis;
  assert.deepEqual(kesin.para_birimleri, [{
    para_birimi: 'TRY', adet: 4, alis_adet: 2, mal_kabul_adet: 0,
    kdv_haric: 15800, kdv: 2050, toplam: 17850, iade_toplam: 360, fiyat_farki_toplam: 110, odeme: { pesin: 12100, haftalik: 0, vadeli: 0, belirsiz: 5750 },
    kdv_gruplari: [{ oran: 10, matrah: 11100, kdv: 1110 }, { oran: 20, matrah: 4700, kdv: 940 }]
  }]);
  assert.deepEqual(kesin.onaysiz.map(({ id, toplam }) => ({ id, toplam })), [{ id: taslak, toplam: 900 }]);
  assert.equal(kesin.kontrol_bekliyor, true);

  const muhasebe = await e.get(`/api/muhasebe/ozet?baslangic=${BAS}&bitis=${BIT}`);
  assert.equal(muhasebe.status, 200);
  assert.deepEqual(muhasebe.data.kesinlesmis_alis, kesin);
  assert.equal(muhasebe.data.tedarikci_odemeleri, 9000);
  const aylik = raporVerisi(1, '2026-08');
  assert.deepEqual(aylik.ozet.kesinlesmis_alis, kesin);
  assert.equal(aylik.ozet.tedarikci_odemeleri, 9000);
  const filtreli = await e.get(`/api/faturalar/ozet?q=Deneme+B&bas=${BAS}&bit=${BIT}`);
  assert.equal(filtreli.status, 200);
  assert.equal(filtreli.data.kesinlesmis_alis.para_birimleri[0].toplam, 6000);
});

test('eski kabuller, belge tarihi ve döviz ayrımı güvenli biçimde işlenir', () => {
  const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube')").run().lastInsertRowid);
  const ted = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Deneme Depo', '0000000001')").run().lastInsertRowid);
  const digerTed = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Deneme Depo 2', '0000000002')").run().lastInsertRowid);
  fatura({ sube, no: 'Deneme İ-1', vkn: '0000000001', matrah: 50, kdv: 5, toplam: 55, kalemler: [[10, 50, 5]] });
  malKabul({ sube, no: ' deneme i-1 ', tarih: '2026-07-31', tedarikci: ted, toplam: 55 });
  const eskiTaslak = fatura({ sube, no: 'Deneme İ-1', vkn: '0000000001', durum: 'okundu', toplam: 55 });
  malKabul({ sube, no: null, faturaId: eskiTaslak, toplam: 55 });
  malKabul({ sube, no: ' deneme i-1 ', tedarikci: digerTed, toplam: 33 });
  const taslak = fatura({ sube, no: 'Deneme Eski', durum: 'kontrol', toplam: 110 });
  malKabul({ sube, no: 'Deneme Eski', faturaId: taslak, toplam: 22 });
  const tarihsiz = fatura({ sube, no: 'Deneme Tarihsiz', tarih: null, toplam: 600 });
  const eksikPara = fatura({ sube, no: 'Deneme Parasız', para: null, toplam: 50 });
  fatura({ sube, no: 'Deneme Döviz', para: 'EUR', matrah: 100, kdv: 20, toplam: 120, kalemler: [[20, 100, 20]] });
  fatura({ sube, no: 'Deneme Fark', tip: 'fiyat_farki', para: 'EUR', matrah: -10, kdv: -1, toplam: -11, kalemler: [[10, 10, 1]] });
  fatura({ sube, no: 'Deneme Negatif İade', tip: 'iade', para: 'EUR', matrah: -10, kdv: -2, toplam: -12, kalemler: [[20, -10, -2]] });
  fatura({ sube, no: 'Deneme Fatura Geç Geldi', tarih: '2026-07-31', matrah: 10, kdv: 0, toplam: 10, kalemler: [[0, 10, 0]] });

  const { kesinlesmis_alis: kesin } = raporVerisi(sube, '2026-08').ozet;
  const [eur, tl] = kesin.para_birimleri;
  assert.equal(tl.para_birimi, 'TRY');
  assert.equal(tl.toplam, 110);
  assert.equal(tl.mal_kabul_adet, 2);
  assert.equal(tl.kdv_haric, null);
  assert.equal(tl.kdv, null);
  assert.deepEqual(tl.kdv_gruplari, [{ oran: 10, matrah: 50, kdv: 5 }, { oran: null, matrah: null, kdv: null }]);
  assert.deepEqual(eur, {
    para_birimi: 'EUR', adet: 3, alis_adet: 1, mal_kabul_adet: 0,
    kdv_haric: 80, kdv: 17, toplam: 97, iade_toplam: 12, fiyat_farki_toplam: -11, odeme: { pesin: 0, haftalik: 0, vadeli: 0, belirsiz: 97 },
    kdv_gruplari: [{ oran: 10, matrah: -10, kdv: -1 }, { oran: 20, matrah: 90, kdv: 18 }]
  });
  assert.deepEqual(kesin.onaysiz.map((x) => x.id), [eskiTaslak, taslak]);
  assert.deepEqual(kesin.haric.map(({ id, neden }) => ({ id, neden })), [
    { id: tarihsiz, neden: 'tarih' }, { id: eksikPara, neden: 'para_birimi' }
  ]);
  assert.equal(raporVerisi(sube, '2026-07').ozet.kesinlesmis_alis.para_birimleri[0].toplam, 10);
});

test('karma KDV oranları kuruşla toplanır ve oranı belirsiz başlık farkı ayrı kalır', () => {
  const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Karma KDV')").run().lastInsertRowid);
  fatura({ sube, no: 'Deneme Karma', matrah: 20.3, kdv: 2.03, toplam: 22.33,
    kalemler: [[0, 5.1, 0], [10, 10.1, null], [20, 5.1, 1.02]] });
  fatura({ sube, no: 'Deneme Oransız', matrah: 10.1, kdv: 1.01, toplam: 11.11 });
  const { kesinlesmis_alis: kesin } = raporVerisi(sube, '2026-08').ozet;
  const [tl] = kesin.para_birimleri;
  assert.equal(tl.toplam, 33.44);
  assert.equal(tl.kdv_haric, 30.4);
  assert.equal(tl.kdv, 3.04);
  assert.deepEqual(tl.kdv_gruplari, [
    { oran: 0, matrah: 5.1, kdv: 0 }, { oran: 10, matrah: 10.1, kdv: 1.01 },
    { oran: 20, matrah: 5.1, kdv: 1.02 }, { oran: null, matrah: 10.1, kdv: 1.01 }
  ]);
  assert.equal(kesin.kontrol_bekliyor, true);
});
