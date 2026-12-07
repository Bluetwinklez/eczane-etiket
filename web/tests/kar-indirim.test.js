// Kar raporlari satis geneline uygulanan yuzde indirimi, puanla odenen kismi ve iadeleri hesaba katar
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let sunucu;
let admin;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  db.exec('DELETE FROM giderler');
});
after(() => sunucu.kapat());

const gun = yerelGun();
const yakin = (a, b, mesaj) => assert.ok(Math.abs(a - b) < 0.011, `${mesaj}: ${a} != ${b}`);

test('yuzde indirimli satis kar raporlarinda zarar gorunur; tam iadede kar sifirlanir', async () => {
  const satis = (await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }], indirim_yuzdesi: 50 })).data;
  const maliyet = satis.kalemler[0].alis_fiyati * 2;
  const beklenen = satis.toplam_tutar - maliyet;
  assert.ok(beklenen < 0, 'senaryo zararina satis olmali');
  const q = `?baslangic=${gun}&bitis=${gun}`;
  const kz = (await admin.get('/api/raporlar/kar-zarar' + q)).data[0];
  yakin(kz.toplam_satis, satis.toplam_tutar, 'kar-zarar cirosu tahsil edilen tutardir');
  yakin(kz.kar, beklenen, 'kar-zarar kari');
  const uk = (await admin.get('/api/raporlar/urun-kar' + q)).data.find((r) => r.ilac_id === 1);
  yakin(uk.kar, beklenen, 'urun kari');
  assert.equal(uk.durum, 'ZARAR');
  assert.equal(uk.zararina_adet, 2);
  const pp = (await admin.get('/api/raporlar/personel-performans' + q)).data;
  yakin(pp.reduce((t, r) => t + (r.brut_kar || 0), 0), beklenen, 'personel brut kari');
  const ut = (await admin.get('/api/raporlar/urun-tipi' + q)).data;
  yakin(ut.reduce((t, r) => t + r.brut_kar, 0), beklenen, 'urun tipi brut kari');
  const ecs = (await admin.get('/api/raporlar/en-cok-satan' + q)).data;
  yakin(ecs.reduce((t, r) => t + r.toplam_ciro, 0), satis.toplam_tutar, 'en cok satan cirosu');

  // Tamami stoga iade edilirse ciro ve maliyet geri doner: kar sifir
  const iade = await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet: 2 }] });
  assert.equal(iade.status, 201, JSON.stringify(iade.data));
  yakin((await admin.get('/api/raporlar/kar-zarar' + q)).data[0].kar, 0, 'iade sonrasi kar-zarar');
  const uk2 = (await admin.get('/api/raporlar/urun-kar' + q)).data.find((r) => r.ilac_id === 1);
  yakin(uk2.kar, 0, 'iade sonrasi urun kari');
  yakin(uk2.iade, satis.toplam_tutar, 'urun karinda iade tutari');
});

test('indirimsiz satista kar raporlari degismez', async () => {
  const satis = (await admin.post('/api/satislar', { kalemler: [{ ilac_id: 2, adet: 1 }] })).data;
  const beklenen = satis.toplam_tutar - satis.kalemler[0].alis_fiyati;
  const uk = (await admin.get(`/api/raporlar/urun-kar?baslangic=${gun}&bitis=${gun}`)).data.find((r) => r.ilac_id === 2);
  yakin(uk.ciro, satis.toplam_tutar, 'ciro');
  yakin(uk.kar, beklenen, 'kar');
});

for (const [ilacId, stogaAl, iadeGunu] of [[1, true, '2026-01-15'], [2, false, '2026-01-16']]) {
  test(`önceki gün satılan ürünün iadesi, satışsız günde ürüne yansır (stoğa dönüş: ${stogaAl})`, async () => {
    const cevap = await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilacId, adet: 1 }] });
    assert.equal(cevap.status, 201, JSON.stringify(cevap.data));
    const satis = cevap.data;
    const kalem = satis.kalemler[0];
    db.prepare('UPDATE satislar SET tarih = ? WHERE id = ?').run('2026-01-14 12:00:00', satis.id);

    const iade = await admin.post('/api/iadeler', {
      satis_id: satis.id,
      stoga_geri_al: stogaAl,
      kalemler: [{ satis_kalem_id: kalem.id, adet: 1 }]
    });
    assert.equal(iade.status, 201, JSON.stringify(iade.data));
    db.prepare('UPDATE iadeler SET tarih = ? WHERE satis_id = ?').run(iadeGunu + ' 12:00:00', satis.id);

    const q = `?baslangic=${iadeGunu}&bitis=${iadeGunu}`;
    const beklenenMaliyet = stogaAl ? -kalem.alis_fiyati : 0;
    const beklenenKar = -satis.toplam_tutar - beklenenMaliyet;
    const gunRapor = await admin.get('/api/raporlar/kar-zarar' + q);
    assert.equal(gunRapor.status, 200);
    yakin(gunRapor.data[0].kar, beklenenKar, 'günlük kâr');
    const urunRapor = await admin.get('/api/raporlar/urun-kar' + q);
    assert.equal(urunRapor.status, 200);
    const urun = urunRapor.data.find((r) => r.ilac_id === ilacId);
    assert.ok(urun, 'satışsız günde iade edilen ürün bulunmalı');
    assert.equal(urun.ilac_adi, kalem.ilac_adi);
    assert.equal(urun.adet, 0);
    assert.equal(urun.zararina_adet, 0);
    assert.equal(urun.marj, null);
    yakin(urun.iade, satis.toplam_tutar, 'iade tutarı');
    yakin(urun.ciro, -satis.toplam_tutar, 'net ciro');
    yakin(urun.maliyet, beklenenMaliyet, 'net maliyet');
    yakin(urun.kar, beklenenKar, 'ürün kârı');
  });
}

test('vadesi gelen ileri tarihli fiyat satistan once uygulanir (saatlik zamanlayiciyi beklemez)', async () => {
  const { db: v } = require('../server/db');
  const eski = v.prepare('SELECT satis_fiyati FROM ilaclar WHERE id = 4').get().satis_fiyati;
  const yeni = Math.round((eski + 7.25) * 100) / 100;
  // Zam bugun yururluge girdi; zamanlayici henuz calismadi
  v.prepare("INSERT INTO ileri_fiyatlar (ilac_id, yeni_fiyat, gecerlilik_tarihi, kaynak) VALUES (4, ?, ?, 'elle')").run(yeni, gun);
  const onizleme = (await admin.post('/api/satislar/onizleme', { kalemler: [{ ilac_id: 4, adet: 1 }] })).data;
  assert.equal(onizleme.kalemler[0].birim_fiyat, yeni, 'onizleme yeni fiyati gosterir');
  const satis = (await admin.post('/api/satislar', { kalemler: [{ ilac_id: 4, adet: 1 }] })).data;
  assert.equal(satis.kalemler[0].birim_fiyat, yeni, 'satis yeni fiyattan yapilir');
  assert.equal(v.prepare("SELECT durum FROM ileri_fiyatlar WHERE ilac_id = 4 ORDER BY id DESC").get().durum, 'uygulandi');
  // Yarina planlanan fiyat bugun uygulanmaz
  v.prepare("INSERT INTO ileri_fiyatlar (ilac_id, yeni_fiyat, gecerlilik_tarihi, kaynak) VALUES (4, 999, ?, 'elle')").run(yerelGun(1));
  assert.equal((await admin.post('/api/satislar', { kalemler: [{ ilac_id: 4, adet: 1 }] })).data.kalemler[0].birim_fiyat, yeni);
});
