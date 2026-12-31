// Müşteri listesi yalnız ekrandaki alanları taşır; telefonun borçlu listesi sunucuda aranır ve sayfalanır. Tutarlar elle hesaplanmıştır.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const GIZLI = ['UYDURMA NOT', 'UYDURMA ADRES', '10000000146', '1980-01-01', 'gebe'];
let sunucu;
const istemci = {};
let id;
const al = async (rol, yol) => {
  const r = await istemci[rol].get(yol);
  assert.equal(r.status, 200, yol);
  return r.data;
};

before(async () => {
  sunucu = await sunucuBaslat();
  for (const rol of ['admin', 'eczaci', 'kasiyer']) istemci[rol] = await girisliIstemci(sunucu.base, rol);
  db.exec('DELETE FROM cari_hareketler');
  id = Number(db.prepare(`INSERT INTO musteriler (ad_soyad, telefon, email, adres, saglik_notu, tc_no, dogum_tarihi, gebelik_durumu)
    VALUES ('Alan Deneme', '0555 000 41 07', 'deneme@example.com', 'UYDURMA ADRES', 'UYDURMA NOT', '10000000146', '1980-01-01', 'gebe')`).run().lastInsertRowid);
});
after(() => sunucu.kapat());

test('liste hiçbir rolde sağlık notu, adres, TC, doğum tarihi taşımaz', async () => {
  const kisa = ['id', 'ad_soyad', 'telefon', 'puan'];
  const masaustu = ['id', 'ad_soyad', 'telefon', 'email', 'anonimlestirme_tarihi', 'saglik_notu_var', 'puan', 'segment', 'segment_adi', 'son_alim'];
  for (const rol of ['admin', 'eczaci', 'kasiyer']) {
    for (const [sorgu, alanlar] of [['', kisa], ['?q=Alan&limit=6', kisa], ['?q=Alan&sayfali=1&limit=100', kisa],
      ['?q=Alan&sayfali=1&limit=100&segmentler=1', masaustu], ['?q=Alan&sayfali=1&secici=1', ['id', 'ad_soyad', 'telefon']]]) {
      const veri = await al(rol, '/api/musteriler' + sorgu);
      const satir = (veri.satirlar || veri).find((m) => m.id === id);
      assert.deepEqual(Object.keys(satir), alanlar, `${rol} ${sorgu}`);
      const metin = JSON.stringify(veri);
      for (const g of GIZLI) assert.ok(!metin.includes(g), `${rol} ${sorgu}: ${g}`);
      if (alanlar === masaustu) assert.equal(satir.saglik_notu_var, 1);
    }
  }
});

test('kişi açılınca ayrıntı rolüne göre eskisi gibi gelir', async () => {
  const eczaci = await al('eczaci', `/api/musteriler/${id}`);
  assert.deepEqual([eczaci.adres, eczaci.saglik_notu, eczaci.tc_no], ['UYDURMA ADRES', 'UYDURMA NOT', '10000000146']);
  const kasiyer = await al('kasiyer', `/api/musteriler/${id}`);
  assert.deepEqual([kasiyer.tc_no, kasiyer.tc_kayitli], [null, true]);
});

test('borçlu sayfası: toplam sayfanın değil bütün borçluların; alacaklı müşteri ve kapanmış borç girmez', async () => {
  const cari = db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, tarih) VALUES (?, 1, ?, ?, datetime('now', '-40 days'))");
  const kisi = (ad, tel) => Number(db.prepare('INSERT INTO musteriler (ad_soyad, telefon) VALUES (?, ?)').run(ad, tel).lastInsertRowid);
  cari.run(id, 'borc', 100.1);
  const b = kisi('Borçlu Şükran', '+90 (533) 000 90 45');
  cari.run(b, 'borc', 250.2);
  cari.run(b, 'tahsilat', 50);
  cari.run(kisi('Borçlu Üç', null), 'borc', 100.1);
  cari.run(kisi('Alacaklı', null), 'tahsilat', 30);
  const kapali = kisi('Kapalı', null);
  cari.run(kapali, 'borc', 10);
  cari.run(kapali, 'tahsilat', 10);

  // 200,20 + 100,10 + 100,10 = 400,40
  const ilk = await al('kasiyer', '/api/veresiye?limit=2&offset=0&surum=');
  assert.deepEqual([ilk.toplam, ilk.toplam_borc, ilk.musteriler.map((m) => m.bakiye)], [3, 400.4, [200.2, 100.1]]);
  assert.deepEqual(Object.keys(ilk.musteriler[0]), ['id', 'ad_soyad', 'telefon', 'bakiye', 'bekleyen_gun']);
  assert.equal(ilk.musteriler[1].bekleyen_gun, 40);
  const son = await al('kasiyer', `/api/veresiye?limit=2&offset=2&surum=${ilk.surum}`);
  assert.deepEqual([son.toplam_borc, son.yenilendi, son.musteriler.map((m) => m.ad_soyad)], [400.4, false, ['Borçlu Üç']]);
  assert.equal(ilk.toplam_borc, (await al('admin', '/api/veresiye')).ozet.toplam_alacak);

  for (const [q, adlar] of [['sukran', ['Borçlu Şükran']], ['05330009045', ['Borçlu Şükran']], ['4107', ['Alan Deneme']], ['10000000146', []], ['alacakli', []]]) {
    const r = await al('admin', '/api/veresiye?' + new URLSearchParams({ q, limit: 100 }));
    assert.deepEqual(r.musteriler.map((m) => m.ad_soyad), adlar, q);
  }
  // Sayfa arasında liste değişirse baştan verilir
  cari.run(kisi('Borçlu Yeni', null), 'borc', 500);
  const yeni = await al('kasiyer', `/api/veresiye?limit=2&offset=2&surum=${ilk.surum}`);
  assert.deepEqual([yeni.yenilendi, yeni.toplam_borc, yeni.musteriler[0].ad_soyad], [true, 900.4, 'Borçlu Yeni']);
});
