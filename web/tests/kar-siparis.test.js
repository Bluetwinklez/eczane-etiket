const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { yerelGun } = require('../server/zaman');

test('SKT onceligi, otomatik siparis onerisi, urun/depo kari ve oneri satisi', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const k = await girisliIstemci(s.base, 'kasiyer');
    const il = (await e.get('/api/ilaclar')).data;
    const parol = il.find((i) => i.ad.startsWith('Parol'));
    const nurofen = il.find((i) => i.ad.startsWith('Nurofen'));

    // Iki depodan Parol alimi: Ucuz Depo daha ucuz. Miat bugune gore yazilir: gecmis parti onerilmez
    const yakinSkt = yerelGun(60);
    const ucuz = (await e.post('/api/tedarikciler', { firma_adi: 'Ucuz Depo' })).data;
    const pahali = (await e.post('/api/tedarikciler', { firma_adi: 'Pahalı Depo' })).data;
    await e.post('/api/mal-kabul', { tedarikci_id: pahali.id, kalemler: [{ ilac_id: parol.id, adet: 5, alis_fiyati: 20 }] });
    await e.post('/api/mal-kabul', { tedarikci_id: ucuz.id, kalemler: [{ ilac_id: parol.id, adet: 5, alis_fiyati: 15, skt: yakinSkt, parti_no: 'P1' }] });

    // Oneriden eklenen urunle satis (kasiyer)
    const satis = await k.post('/api/satislar', { odeme_tipi: 'nakit', kalemler: [{ ilac_id: nurofen.id, adet: 1 }, { ilac_id: parol.id, adet: 2, oneri: 1 }] });
    assert.equal(satis.status, 201, JSON.stringify(satis.data));

    const perf = (await e.get('/api/raporlar/personel-performans')).data;
    const kasiyer = perf.find((p) => p.rol === 'kasiyer');
    assert.equal(kasiyer.oneri_adedi, 1);
    assert.ok(kasiyer.oneri_cirosu > 0);
    assert.ok('brut_kar' in kasiyer);

    const uk = (await e.get('/api/raporlar/urun-kar')).data;
    const p = uk.find((x) => x.ilac_id === parol.id);
    assert.equal(p.adet, 2);
    assert.equal(p.kar, Math.round((p.ciro - p.maliyet) * 100) / 100);
    const dk = (await e.get('/api/raporlar/depo-kar')).data;
    assert.ok(dk.some((x) => x.depo === 'Ucuz Depo' || x.depo === 'Pahalı Depo'));
    assert.equal((await k.get('/api/raporlar/urun-kar')).status, 403, 'kasiyer maliyet goremez');

    // SKT onceligi
    const skt = (await k.post('/api/oneriler/sepet', { ilac_ids: [parol.id] })).data;
    assert.equal(skt[0].once_parti.skt, yakinSkt);
    assert.equal(skt[0].once_parti.parti_no, 'P1');

    // Otomatik siparis: Parol'u bitmek uzere yap
    await e.post(`/api/ilaclar/${parol.id}/stok`, { adet: (await e.get(`/api/ilaclar/${parol.id}`)).data.stok, tip: 'cikis' });
    for (let i = 0; i < 3; i++) await k.post('/api/satislar', { odeme_tipi: 'nakit', kalemler: [{ ilac_id: nurofen.id, adet: 1 }] });
    const o = (await e.get('/api/siparisler/oneri?gun=7')).data;
    const g = o.gruplar.find((x) => x.kalemler.some((y) => y.ilac_id === parol.id));
    assert.ok(g, JSON.stringify(o));
    assert.equal(g.tedarikci, 'Ucuz Depo', 'en ucuz depo secilir');
    const kalem = g.kalemler.find((y) => y.ilac_id === parol.id);
    assert.equal(kalem.tahmini_birim_fiyat, 15);
    assert.equal(kalem.alternatifler[0].tedarikci, 'Pahalı Depo');

    const r = await e.post('/api/siparisler/oneri', { gruplar: [{ tedarikci_id: g.tedarikci_id, kalemler: [{ ilac_id: parol.id, istenen_adet: kalem.istenen_adet, tahmini_birim_fiyat: 15 }] }] });
    assert.equal(r.status, 201);
    assert.equal(r.data.siparisler.length, 1);
    // Yoldaki siparis tekrar onerilmez
    const o2 = (await e.get('/api/siparisler/oneri?gun=7')).data;
    assert.ok(!o2.gruplar.some((x) => x.kalemler.some((y) => y.ilac_id === parol.id)));
    assert.equal((await e.post('/api/siparisler/oneri', { gruplar: [{ tedarikci_id: null, kalemler: [] }] })).status, 400);
  } finally {
    await s.kapat();
  }
});
