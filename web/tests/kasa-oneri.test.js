const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');

test('kasa onerileri, hasta notu ve toplu urun bilgisi', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const k = await girisliIstemci(s.base, 'kasiyer');
    const il = (await e.get('/api/ilaclar')).data;
    const voltaren = il.find((i) => i.ad.startsWith('Voltaren'));
    const parol = il.find((i) => i.ad.startsWith('Parol'));
    // Oneri eslesmesi icin stokta bir bandaj urunu
    const bandaj = (await e.post('/api/ilaclar', { ad: 'Elastik Bandaj 10cm', barkod: '8690000000017', kategori: 'Medikal', urun_tipi: 'medikal', satis_fiyati: 45, alis_fiyati: 20 })).data;
    await e.post(`/api/ilaclar/${bandaj.id}/stok`, { adet: 5, tip: 'giris' });

    const sepet = (await k.post('/api/urun-rehberi/sepet', { ilac_ids: [voltaren.id, parol.id, 999999] })).data;
    const v = sepet.find((x) => x.ilac_id === voltaren.id);
    assert.ok(v.hastaya_sorun.length > 0);
    assert.ok(v.oneriler.some((o) => o.urunler.some((u) => u.id === bandaj.id)), 'stoktaki bandaj onerilir');
    // Sepette olan urun tekrar onerilmez
    const v2 = (await k.post('/api/urun-rehberi/sepet', { ilac_ids: [voltaren.id, bandaj.id] })).data[0];
    assert.ok(!v2.oneriler.some((o) => o.urunler.some((u) => u.id === bandaj.id)));

    // Satis + hasta notu
    const m = (await e.post('/api/musteriler', { ad_soyad: 'Ayşe Yılmaz', telefon: '05321112233' })).data;
    const satis = (await k.post('/api/satislar', { kalemler: [{ ilac_id: voltaren.id, adet: 1, kullanim: 'Günde 3 kez ince tabaka' }], odeme_tipi: 'nakit', musteri_id: m.id })).data;
    const not = (await k.get(`/api/urun-rehberi/hasta-notu/${satis.id}`)).data;
    assert.match(not.metin, /Merhaba Ayşe/);
    assert.match(not.metin, /Günde 3 kez ince tabaka/, 'kasada yazilan kullanim onceliklidir');
    assert.match(not.metin, /Dikkat:/);
    assert.equal(not.telefon, '05321112233');
    assert.equal((await k.get('/api/urun-rehberi/hasta-notu/999999')).status, 404);

    // Toplu olusturma
    assert.equal((await k.post('/api/urun-rehberi/toplu', { adet: 2 })).status, 403);
    delete process.env.ANTHROPIC_API_KEY;
    assert.equal((await e.post('/api/urun-rehberi/toplu', { adet: 2 })).status, 503);
    process.env.ANTHROPIC_API_KEY = 'test';
    const uretilen = [];
    app.locals.rehberUretici = async (ilac) => {
      uretilen.push(ilac.id);
      if (uretilen.length === 2) throw Object.assign(new Error('bilgi yok'), { kullanici: true });
      return { olusturan: 'test', veri: { ozet: `${ilac.ad} özeti`, kullanim: ['1x1'] } };
    };
    const once = (await e.get('/api/urun-rehberi/toplu/durum')).data.eksik;
    const r = await e.post('/api/urun-rehberi/toplu', { adet: 3 });
    assert.equal(r.status, 202);
    assert.equal(r.data.toplam, 3);
    let d;
    for (let i = 0; i < 50; i++) {
      d = (await e.get('/api/urun-rehberi/toplu/durum')).data;
      if (!d.calisiyor) break;
      await new Promise((x) => setTimeout(x, 20));
    }
    assert.equal(d.tamamlanan, 2);
    assert.equal(d.hatali, 1);
    assert.match(d.son_hata, /bilgi yok/);
    assert.equal(d.eksik, once - 2);
    assert.ok(!uretilen.includes(voltaren.id), 'rehberi olan urun atlanir');
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.rehberUretici;
    await s.kapat();
  }
});
