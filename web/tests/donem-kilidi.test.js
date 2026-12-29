// Donem kilidi: kilit tarihine kadarki giderler, tedarikci hareketleri, cek/senet, alis iadesi ve
// alis faturasi duzeltme/silme reddedilir; sonrasi serbest. Kilidi yalnizca yonetici koyar/kaldirir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const gunOnce = (n) => {
  const d = new Date(yerelGun() + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
};

test('donem kilidi kilitli gunlerin kayitlarini korur', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const eski = gunOnce(20);
    const kilit = gunOnce(10);
    const yeni = gunOnce(5);
    const ted = db.prepare('SELECT id FROM tedarikciler ORDER BY id LIMIT 1').get().id;

    // Kilitten once girilen eski kayitlar
    const gider = (await eczaci.post('/api/giderler', { kategori: 'diger', tutar: 50, tarih: eski })).data;
    assert.ok(gider.id, JSON.stringify(gider));
    const hareket = (await admin.post(`/api/tedarikciler/${ted}/hareketler`, { tip: 'odeme', tutar: 10, belge_tarihi: eski })).data.hareket;
    const cek = (await eczaci.post('/api/cek-senet', { tur: 'cek', yon: 'alinan', taraf: 'X', tutar: 5, vade_tarihi: yeni, duzenleme_tarihi: eski })).data;
    const fatura = (await eczaci.post('/api/faturalar/elle')).data.id;
    db.prepare('UPDATE faturalar SET tarih = ? WHERE id = ?').run(eski, fatura);

    // Ayar: yalnizca yonetici; bugun ve ileri tarih olmaz
    assert.equal((await eczaci.put('/api/ayarlar/donem-kilidi', { tarih: kilit })).status, 403);
    assert.equal((await admin.put('/api/ayarlar/donem-kilidi', { tarih: yerelGun() })).status, 400);
    assert.equal((await admin.put('/api/ayarlar/donem-kilidi', { tarih: '2026-02-30' })).status, 400);
    for (const tarih of ['2026-13-45', '2026-00-10', '2026-12-32']) {
      const yanit = await admin.put('/api/ayarlar/donem-kilidi', { tarih });
      assert.equal(yanit.status, 400, tarih);
      assert.equal(yanit.data.error, 'Kilit tarihi geçersiz');
    }
    assert.deepEqual((await admin.put('/api/ayarlar/donem-kilidi', { tarih: kilit })).data, { tarih: kilit });
    for (const govde of [{}, { tarhi: null }, { tarih: '' }]) {
      assert.equal((await admin.put('/api/ayarlar/donem-kilidi', govde)).status, 400);
      assert.deepEqual((await admin.get('/api/ayarlar/donem-kilidi')).data, { tarih: kilit });
    }
    assert.deepEqual((await eczaci.get('/api/ayarlar/donem-kilidi')).data, { tarih: kilit });

    // Kilitli gun: eklenemez, degistirilemez, silinemez
    const r = await eczaci.post('/api/giderler', { kategori: 'diger', tutar: 1, tarih: kilit });
    assert.equal(r.status, 409);
    assert.match(r.data.error, /dönem kilitli/);
    assert.equal((await eczaci.put(`/api/giderler/${gider.id}`, { kategori: 'diger', tutar: 60 })).status, 409);
    assert.equal((await eczaci.del(`/api/giderler/${gider.id}`)).status, 409);
    assert.equal((await admin.post(`/api/tedarikciler/${ted}/hareketler`, { tip: 'odeme', tutar: 1, belge_tarihi: eski })).status, 409);
    assert.equal((await admin.del(`/api/tedarikciler/hareketler/${hareket.id}`)).status, 409);
    assert.equal((await eczaci.post('/api/muhasebe/alis-iadesi', { tedarikci_id: ted, tutar: 1, belge_tarihi: kilit })).status, 409);
    assert.equal((await eczaci.post('/api/cek-senet', { tur: 'cek', yon: 'alinan', taraf: 'Y', tutar: 5, vade_tarihi: yeni, duzenleme_tarihi: eski })).status, 409);
    assert.equal((await admin.del(`/api/cek-senet/${cek.id}`)).status, 409);
    assert.equal((await eczaci.put(`/api/faturalar/${fatura}`, { notlar: 'x' })).status, 409);
    assert.equal((await eczaci.del(`/api/faturalar/${fatura}`)).status, 409);
    // Acik gundeki kayit kilitli gune tasinamaz
    const yeniGider = (await eczaci.post('/api/giderler', { kategori: 'diger', tutar: 2, tarih: yeni })).data;
    assert.ok(yeniGider.id);
    assert.equal((await eczaci.put(`/api/giderler/${yeniGider.id}`, { kategori: 'diger', tutar: 2, tarih: eski })).status, 409);
    assert.equal((await eczaci.put(`/api/giderler/${yeniGider.id}`, { kategori: 'diger', tutar: 3 })).status, 200);
    // Bugunun kaydi serbest
    assert.equal((await eczaci.post('/api/giderler', { kategori: 'diger', tutar: 1 })).status, 201);

    // Kilit kaldirilinca eski kayit duzeltilir
    assert.deepEqual((await admin.put('/api/ayarlar/donem-kilidi', { tarih: null })).data, { tarih: null });
    assert.equal((await eczaci.put(`/api/giderler/${gider.id}`, { kategori: 'diger', tutar: 60 })).status, 200);
    assert.equal((await eczaci.del(`/api/faturalar/${fatura}`)).status, 204);
  } finally {
    await s.kapat();
  }
});
