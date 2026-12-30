// Kor kasa kapanisi: ayar acikken kasiyer sayimdan once beklenen tutari, sonra farki gormez;
// X raporu kasiyere kapali; eczaci ve yonetici her seyi gorur. Ayar kapaliyken eski davranis.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

test('kor kasa kapanisi kasiyerden beklenen tutari ve farki gizler', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const satis = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }] })).data;

    // Varsayilan kapali: kasiyer beklenen nakdi gorur
    assert.equal((await kasiyer.get('/api/ayarlar')).data.kor_kapanis, false);
    assert.equal((await kasiyer.get('/api/kasa-kapanislari/ozet')).data.nakit, satis.toplam_tutar);

    // Yalnizca yonetici acar; gecersiz deger reddedilir; indirim limiti korunur
    assert.equal((await eczaci.put('/api/ayarlar', { kor_kapanis: true })).status, 403);
    assert.equal((await admin.put('/api/ayarlar', { kor_kapanis: 'evet' })).status, 400);
    const limit = (await admin.get('/api/ayarlar')).data.kasiyer_indirim_limiti;
    const acik = await admin.put('/api/ayarlar', { kor_kapanis: true });
    assert.equal(acik.status, 200);
    assert.deepEqual(acik.data, { kasiyer_indirim_limiti: limit, kor_kapanis: true, kasiyer_kasa_cikis_limiti: 500 });

    const ozet = (await kasiyer.get('/api/kasa-kapanislari/ozet')).data;
    assert.equal(ozet.kor, true);
    assert.equal(ozet.nakit, undefined);
    assert.equal(ozet.toplam, undefined);
    assert.equal((await kasiyer.get('/api/kasa-kapanislari/x-raporu')).status, 403);
    // Eczaci her seyi gorur
    assert.equal((await eczaci.get('/api/kasa-kapanislari/ozet')).data.nakit, satis.toplam_tutar);
    assert.equal((await eczaci.get('/api/kasa-kapanislari/x-raporu')).status, 200);

    // Kasiyer kapatir: yanitta sistem tutari ve fark yok
    const kapanis = await kasiyer.post('/api/kasa-kapanislari', { nakit_sayilan: 1 });
    assert.equal(kapanis.status, 201);
    assert.equal(kapanis.data.kor, true);
    assert.equal(kapanis.data.fark, undefined);
    assert.equal(kapanis.data.nakit_sistem, undefined);
    // Gecmiste de gizli; eczaci farki gorur
    const k = (await kasiyer.get('/api/kasa-kapanislari')).data[0];
    assert.equal(k.fark, undefined);
    assert.equal(k.toplam_sistem, undefined);
    assert.equal(k.nakit_sayilan, 1);
    const e = (await eczaci.get('/api/kasa-kapanislari')).data[0];
    assert.equal(e.fark, Math.round((1 - satis.toplam_tutar) * 100) / 100);

    // Indirim limiti degistirilirken kor kapanis gonderilmezse ayar korunur
    assert.equal((await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 7 })).data.kor_kapanis, true);
    assert.equal((await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 7, kor_kapanis: false })).data.kor_kapanis, false);
    assert.equal((await kasiyer.get('/api/kasa-kapanislari/x-raporu')).status, 200);
  } finally {
    await s.kapat();
  }
});
