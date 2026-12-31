const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

let sunucu;
let admin;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
after(() => sunucu.kapat());

test('urun tipi verilmezse ilac olarak kaydedilir, gecersiz tip reddedilir', async () => {
  const varsayilan = await admin.post('/api/ilaclar', { ad: 'Tip Test A', satis_fiyati: 10 });
  assert.equal(varsayilan.status, 201);
  assert.equal(varsayilan.data.urun_tipi, 'ilac');

  const gecersiz = await admin.post('/api/ilaclar', { ad: 'Tip Test B', satis_fiyati: 10, urun_tipi: 'uzay' });
  assert.equal(gecersiz.status, 400);
});

test('duzenlemede tip gonderilmezse mevcut tip korunur', async () => {
  const krem = await admin.post('/api/ilaclar', { ad: 'Tip Test Krem', satis_fiyati: 50, urun_tipi: 'dermokozmetik' });
  assert.equal(krem.status, 201);
  const guncel = await admin.put(`/api/ilaclar/${krem.data.id}`, { ad: 'Tip Test Krem 2', satis_fiyati: 55 });
  assert.equal(guncel.status, 200);
  assert.equal(guncel.data.urun_tipi, 'dermokozmetik');

  const tipDegisti = await admin.put(`/api/ilaclar/${krem.data.id}`, { ad: 'Tip Test Krem 2', satis_fiyati: 55, urun_tipi: 'medikal' });
  assert.equal(tipDegisti.data.urun_tipi, 'medikal');
});

test('liste urun tipine gore filtrelenebilir', async () => {
  const takviyeler = (await admin.get('/api/ilaclar?urun_tipi=takviye')).data;
  assert.ok(takviyeler.length > 0, 'seed takviye urunleri olmali');
  assert.ok(takviyeler.every((u) => u.urun_tipi === 'takviye'));
});

test('urun tipi raporu tiplere gore ciroyu ve paylari verir', async () => {
  const takviye = (await admin.get('/api/ilaclar?urun_tipi=takviye')).data.find((u) => u.stok > 0);
  const satis = await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }, { ilac_id: takviye.id, adet: 1 }] });
  assert.equal(satis.status, 201);

  const rapor = (await admin.get('/api/raporlar/urun-tipi')).data;
  const tipler = rapor.map((r) => r.urun_tipi);
  assert.ok(tipler.includes('ilac'));
  assert.ok(tipler.includes('takviye'));
  assert.equal(rapor.find((r) => r.urun_tipi === 'takviye').urun_tipi_adi, 'Gıda Takviyesi');
  const toplamPay = rapor.reduce((t, r) => t + r.ciro_payi, 0);
  assert.ok(Math.abs(toplamPay - 100) < 0.5);
});

test('urun tipi raporu iadeyi urun kar raporu gibi duser ve kurusa yuvarlar', async () => {
  const { db } = require('../server/db');
  const urun = async (ad, urun_tipi) => {
    const { id } = (await admin.post('/api/ilaclar', { ad, urun_tipi, satis_fiyati: 33.35, alis_fiyati: 20.1 })).data;
    await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 20 });
    return id;
  };
  const sat = async (id, adet) => (await admin.post('/api/satislar', { kalemler: [{ ilac_id: id, adet }], indirim_yuzdesi: 7 })).data;
  const iade = async (satis, adet, stoga_geri_al) => {
    const r = await admin.post('/api/iadeler', { satis_id: satis.id, stoga_geri_al, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet }] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    db.prepare("UPDATE iadeler SET tarih = '2026-03-10 09:00:00' WHERE id = ?").run(r.data.id);
    return r.data.toplam_tutar;
  };
  const [krem, cihaz] = [await urun('Iadeli krem', 'dermokozmetik'), await urun('Iadeli cihaz', 'medikal')];
  const satis = await sat(krem, 7);
  db.prepare("UPDATE satislar SET tarih = '2026-03-10 08:00:00' WHERE id = ?").run(satis.id);
  const eski = await sat(cihaz, 1);
  db.prepare("UPDATE satislar SET tarih = '2026-03-01 08:00:00' WHERE id = ?").run(eski.id);
  const donen = await iade(satis, 2, true) + await iade(satis, 1, false);
  const cihazIadesi = await iade(eski, 1, true);

  const q = '?baslangic=2026-03-10&bitis=2026-03-10';
  const rapor = (await admin.get('/api/raporlar/urun-tipi' + q)).data;
  const kar = (await admin.get('/api/raporlar/urun-kar' + q)).data;
  const y2 = (n) => Math.round(n * 100) / 100;
  assert.deepEqual(rapor.map((r) => [r.urun_tipi, r.toplam_adet, r.toplam_ciro]),
    [['dermokozmetik', 4, y2(satis.toplam_tutar - donen)], ['medikal', 0, -cihazIadesi]]);
  for (const [tip, id] of [['dermokozmetik', krem], ['medikal', cihaz]]) {
    const [t, k] = [rapor.find((r) => r.urun_tipi === tip), kar.find((r) => r.ilac_id === id)];
    assert.deepEqual([t.toplam_adet, t.toplam_ciro, t.brut_kar], [k.adet, k.ciro, k.kar]);
  }
});

test('personel performans raporu ciro ve kari iadeler dusulmus tek kuralla yazar', async () => {
  const csv = (await admin.get('/api/raporlar/personel-performans?format=csv')).data;
  assert.match(csv, /;Ciro \(TL\);/);
  assert.match(csv, /;Brüt Kâr \(TL\);Maliyeti Eksik Satış;/);
});
