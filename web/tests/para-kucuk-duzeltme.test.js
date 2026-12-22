// Banka eslesmesinin silinen/geri alinan kayitla cozulmesi, SKT kampanyasi, transferde miadi gecmis kutu,
// cek/senette donem kilidi, SGK grup toplaminda iade ve donem uyarisinda iptal edilen satis.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { partiGiris } = require('../server/partiler');

let s, admin;
let sayac = 0;
test.before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
});
test.after(() => s.kapat());

function urun(partiler) {
  sayac += 1;
  const id = Number(db.prepare('INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES (?, ?, 100)').run(`Ürün ${sayac}`, String(9900000100000 + sayac)).lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, partiler.reduce((t, p) => t + p[1], 0));
  for (const [skt, adet] of partiler) partiGiris(id, 1, adet, { skt });
  return id;
}

async function hesapVeEkstre(satirlar) {
  const hesap = (await admin.post('/api/banka/hesaplar', { ad: `Hesap ${++sayac}` })).data;
  const tr = yerelGun().split('-').reverse().join('.');
  const icerik = ['Tarih;Açıklama;Tutar;Bakiye', ...satirlar.map(([ad, tutar]) => `${tr};${ad};${tutar};`)].join('\n');
  assert.equal((await admin.post(`/api/banka/hesaplar/${hesap.id}/ekstre`, { icerik })).status, 201);
  return () => Object.fromEntries(db.prepare('SELECT aciklama, durum, eslesme_tip, eslesme_notu FROM banka_hareketleri WHERE hesap_id = ?').all(hesap.id).map((h) => [h.aciklama, h]));
}

test('D5: geri alinmis tedarikci odemesi banka hareketiyle eslesmez', async () => {
  const ted = (await admin.post('/api/tedarikciler', { firma_adi: 'Depo A' })).data;
  const odeme = (await admin.post(`/api/tedarikciler/${ted.id}/hareketler`, { tip: 'odeme', tutar: 5000, odeme_sekli: 'havale' })).data;
  assert.equal((await admin.del(`/api/tedarikciler/hareketler/${odeme.hareket.id}`)).status, 204);
  const oku = await hesapVeEkstre([['HAVALE', '-5000,00']]);
  assert.equal(oku().HAVALE.durum, 'bekliyor');
});

test('D6: eslesen gider, cek, sigorta tahsilati ve tedarikci odemesi silinince hareket bekliyora doner', async () => {
  const gider = (await admin.post('/api/giderler', { kategori: 'kira', tutar: 701, tarih: yerelGun() })).data;
  const cek = (await admin.post('/api/cek-senet', { tur: 'cek', yon: 'alinan', taraf: 'X', tutar: 702, vade_tarihi: yerelGun() })).data;
  const cek2 = (await admin.post('/api/cek-senet', { tur: 'cek', yon: 'verilen', taraf: 'Y', tutar: 703, vade_tarihi: yerelGun() })).data;
  const kurum = Number(db.prepare("INSERT INTO sigorta_kurumlari (sube_id, ad) VALUES (1, 'Kurum K')").run().lastInsertRowid);
  const tahsilat = (await admin.post(`/api/ozel-sigorta/kurumlar/${kurum}/tahsilat`, { tutar: 704 })).data;
  const ted = (await admin.post('/api/tedarikciler', { firma_adi: 'Depo B' })).data;
  const odeme = (await admin.post(`/api/tedarikciler/${ted.id}/hareketler`, { tip: 'odeme', tutar: 705, odeme_sekli: 'havale' })).data;
  const oku = await hesapVeEkstre([['GIDER', '-701,00'], ['ALINAN', '702,00'], ['VERILEN', '-703,00'], ['SIGORTA', '704,00'], ['ODEME', '-705,00']]);
  for (const h of Object.values(oku())) assert.equal(h.durum, 'eslesti', h.aciklama);

  assert.equal((await admin.del(`/api/giderler/${gider.id}`)).status, 204);
  assert.equal(oku().GIDER.durum, 'bekliyor');
  assert.match(oku().GIDER.eslesme_notu, /yeniden eşleştirin/);
  assert.equal((await admin.put(`/api/cek-senet/${cek.id}/durum`, { durum: 'karsiliksiz' })).status, 200);
  assert.equal(oku().ALINAN.durum, 'bekliyor');
  assert.equal((await admin.del(`/api/cek-senet/${cek2.id}`)).status, 200);
  assert.equal(oku().VERILEN.durum, 'bekliyor');
  assert.equal((await admin.del(`/api/ozel-sigorta/tahsilat/${tahsilat.id}`)).status, 200);
  assert.equal(oku().SIGORTA.durum, 'bekliyor');
  assert.equal((await admin.del(`/api/tedarikciler/hareketler/${odeme.hareket.id}`)).status, 204);
  assert.equal(oku().ODEME.durum, 'bekliyor');
});

test('D6: onceden sahipsiz kalmis eslesme banka ekrani acilinca onarilir, saglam olan kalir', async () => {
  await admin.post('/api/giderler', { kategori: 'kira', tutar: 811, tarih: yerelGun() });
  const yetim = (await admin.post('/api/giderler', { kategori: 'kira', tutar: 812, tarih: yerelGun() })).data;
  const oku = await hesapVeEkstre([['SAGLAM', '-811,00'], ['YETIM', '-812,00']]);
  db.prepare('DELETE FROM giderler WHERE id = ?').run(yetim.id);
  assert.equal((await admin.get('/api/banka/hesaplar')).status, 200);
  assert.equal(oku().YETIM.durum, 'bekliyor');
  assert.equal(oku().SAGLAM.durum, 'eslesti');
});

test('D7: miadi gecmis kutu SKT kampanyasini kasada engellemez', async () => {
  const id = urun([[yerelGun(-5), 5], [yerelGun(30), 5]]);
  const k = await admin.post('/api/kampanyalar/skt', { ilac_id: id, skt: yerelGun(30), indirim_yuzdesi: 20 });
  assert.equal(k.status, 201);
  assert.equal((await admin.get(`/api/kampanyalar/${k.data.id}/raf-etiketi`)).data.satis_fiyati, 80);
  const satis = await admin.post('/api/satislar', { kalemler: [{ ilac_id: id, adet: 1 }], odeme_tipi: 'nakit' });
  assert.equal(satis.data.toplam_tutar, 80);
});

test('D8: elle transfer miadi gecmis kutuyu onaysiz gondermez', async () => {
  const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('S2')").run().lastInsertRowid);
  const id = urun([[yerelGun(-5), 5], [yerelGun(200), 5]]);
  const gonder = (adet, ek) => admin.post('/api/transferler', { hedef_sube_id: sube, kalemler: [{ ilac_id: id, adet }], ...ek });
  const a = await gonder(3);
  assert.deepEqual(a.data.kalemler.map((k) => [k.adet, k.skt]), [[3, yerelGun(200)]]);
  const b = await gonder(4);
  assert.equal(b.status, 409);
  assert.equal(b.data.kod, 'miadi_gecmis');
  assert.match(b.data.error, /miadı geçmemiş: 2, istenen: 4/);
  const c = await gonder(4, { miadi_gecmis_dahil: true });
  assert.equal(c.status, 201);
  assert.deepEqual(c.data.kalemler.map((k) => [k.adet, k.skt]), [[4, yerelGun(-5)]]);
});

test('D9: kilitli donemdeki cek islemi geri alinamaz, geri alinan tarih silinip kaybolmaz', async () => {
  const D = require('../server/donemKilidi');
  const ac = async () => (await admin.post('/api/cek-senet', { tur: 'cek', yon: 'alinan', taraf: 'Z', tutar: 1000, vade_tarihi: yerelGun(), duzenleme_tarihi: yerelGun(-10) })).data;
  const eski = await ac();
  const yeni = await ac();
  db.prepare("UPDATE cek_senetler SET durum = 'tahsil_edildi', durum_tarihi = ? WHERE id = ?").run(yerelGun(-35), eski.id);
  db.prepare("UPDATE cek_senetler SET durum = 'tahsil_edildi', durum_tarihi = ? WHERE id = ?").run(yerelGun(-2), yeni.id);
  D.kilitAyarla(yerelGun(-30));
  try {
    assert.equal((await admin.put(`/api/cek-senet/${eski.id}/durum`, { durum: 'portfoyde' })).status, 409);
    assert.equal((await admin.del(`/api/cek-senet/${eski.id}`)).status, 409);
    const r = await admin.put(`/api/cek-senet/${yeni.id}/durum`, { durum: 'portfoyde' });
    assert.equal(r.status, 200);
    assert.ok(r.data.aciklama.includes(`Tahsil edildi (${yerelGun(-2).split('-').reverse().join('.')})`), r.data.aciklama);
  } finally {
    D.kilitAyarla(null);
  }
});

test('D10: SGK grup toplami iadeyi duser, tam iade edilen satisi saymaz', async () => {
  const { sgkGruplari } = require('../server/sgkGruplari');
  const gun = yerelGun();
  const id = urun([[yerelGun(300), 20]]);
  const once = sgkGruplari(1, gun, gun).toplam;
  const sat = async (no) => (await admin.post('/api/satislar', { kalemler: [{ ilac_id: id, adet: 2 }], odeme_tipi: 'sgk', sgk_recete: true, recete_no: no })).data;
  const iade = async (satis, adet) => assert.equal((await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet }] })).status, 201);
  await iade(await sat('TAM1'), 2);
  assert.deepEqual(sgkGruplari(1, gun, gun).toplam, once);
  await iade(await sat('YARIM1'), 1);
  assert.deepEqual(sgkGruplari(1, gun, gun).toplam, { adet: once.adet + 1, tutar: once.tutar + 100 });
});

test('D11: iptal edilen satis SGK doneminde mukerrer uyarisi vermez', async () => {
  const id = urun([[yerelGun(300), 5]]);
  const sat = async () => (await admin.post('/api/satislar', { kalemler: [{ ilac_id: id, adet: 1 }], odeme_tipi: 'nakit', recete_no: 'RY1' })).data;
  const iptal = await sat();
  assert.equal((await admin.post(`/api/iadeler/iptal/${iptal.id}`, { neden: 'yanlış' })).status, 201);
  const dogru = await sat();
  db.prepare("INSERT INTO medula_receteler (sube_id, recete_no, alim_tarihi, toplam, satis_id) VALUES (1, 'RY1', ?, 100, ?)").run(yerelGun(), dogru.id);
  const v = (await admin.get(`/api/sgk-donem/${yerelGun().slice(0, 7)}`)).data;
  assert.deepEqual(v.uyarilar.filter((u) => u.kod === 'mukerrer'), []);
});
