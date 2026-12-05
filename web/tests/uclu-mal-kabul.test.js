const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('fatura ve siparis teslimleri parca parca ayni kayitlara islenir', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const ilac = (await admin.get('/api/ilaclar/1')).data;
    const siparis = (await admin.post('/api/siparisler', {
      tedarikci_id: 1, kalemler: [{ ilac_id: ilac.id, istenen_adet: 10, tahmini_birim_fiyat: 20 }]
    })).data;
    const faturaId = Number(db.prepare("INSERT INTO faturalar(sube_id, kaynak, durum, fatura_no) VALUES (1, 'elle', 'onaylandi', 'UC-1')").run().lastInsertRowid);
    db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, barkod, miktar, mf, birim_fiyat, iskonto_orani, kdv_orani, ilac_id)
      VALUES (?, 1, ?, ?, 10, 0, 22.5, 20, 10, ?)`).run(faturaId, ilac.ad, ilac.barkod, ilac.id);
    const adres = `/api/mal-kabul/uclu?siparis_id=${siparis.id}&fatura_id=${faturaId}`;
    assert.equal((await kasiyer.get(adres)).status, 403);
    let ozet = (await admin.get(adres)).data.kalemler[0];
    assert.equal(ozet.fatura_net_birim_fiyati, 19.8);
    assert.equal(ozet.fiyat_farki_yuzde, -1);
    assert.ok(ozet.farklar.includes('fiyat_farki'));
    const ortak = { siparis_id: siparis.id, fatura_id: faturaId };
    assert.ok((await admin.get(`/api/mal-kabul/uclu?siparis_id=${siparis.id}`)).data.kalemler.length);
    const dis = await admin.post('/api/mal-kabul', { ...ortak, kalemler: [{ ilac_id: 2, adet: 1, alis_fiyati: 10 }] });
    assert.equal(dis.status, 400);
    const gtin = ilac.barkod.padStart(14, '0');
    const okut = (bas, adet) => Array.from({ length: adet }, (_, i) => `(01)${gtin}(21)UC${bas + i}(17)291231(10)PARTI`);
    const ilk = await admin.post('/api/mal-kabul', { ...ortak, fiyat_farki_notu: 'Depoyla kontrol et', kalemler: [{ ilac_id: ilac.id, adet: 8, alis_fiyati: 19.8, karekodlar: okut(1, 8) }] });
    assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
    assert.equal((await admin.get(`/api/siparisler/${siparis.id}`)).data.durum, 'kismi_teslim');
    assert.equal((await admin.get('/api/ilaclar/1')).data.stok, ilac.stok + 8);
    ozet = (await admin.get(adres)).data.kalemler[0];
    assert.equal(ozet.kalan, 2);
    assert.equal(ozet.teslim_adedi, 8);
    assert.equal((await admin.get(`/api/faturalar/${faturaId}`)).data.mal_kabul_id, null);
    assert.equal((await admin.put(`/api/siparisler/${siparis.id}/durum`, { durum: 'teslim_alindi' })).status, 409);
    const fazla = await admin.post('/api/mal-kabul', { ...ortak, kalemler: [{ ilac_id: ilac.id, adet: 3, alis_fiyati: 19.8 }] });
    assert.equal(fazla.status, 409);
    const son = await admin.post('/api/mal-kabul', { ...ortak, kalemler: [{ ilac_id: ilac.id, adet: 2, alis_fiyati: 19.8, karekodlar: okut(9, 2) }] });
    assert.equal(son.status, 201, JSON.stringify(son.data));
    assert.equal((await admin.get(`/api/siparisler/${siparis.id}`)).data.durum, 'teslim_alindi');
    assert.equal((await admin.get('/api/ilaclar/1')).data.stok, ilac.stok + 10);
    const fatura = (await admin.get(`/api/faturalar/${faturaId}`)).data;
    assert.equal(fatura.mal_kabul_id, son.data.id);
    assert.equal(fatura.notlar, 'Depoyla kontrol et');
  } finally {
    await s.kapat();
  }
});

test('ikinci subenin siparisine erisilemez, eksik teslim gerekceyle stoksuz kapanir', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const ilac = (await admin.get('/api/ilaclar/2')).data;
    const olustur = (istemci) => istemci.post('/api/siparisler', { tedarikci_id: 1, kalemler: [{ ilac_id: ilac.id, istenen_adet: 5 }] });
    const siparis = (await olustur(admin)).data;
    const subeId = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('İkinci şube')").run().lastInsertRowid);
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(subeId);
    assert.equal((await eczaci.get(`/api/mal-kabul/uclu?siparis_id=${siparis.id}`)).status, 404);
    assert.equal((await eczaci.post(`/api/siparisler/${siparis.id}/kapat`, { gerekce: 'iptal' })).status, 404);
    const teslim = await admin.post('/api/mal-kabul', { siparis_id: siparis.id, kalemler: [{ ilac_id: ilac.id, adet: 2, alis_fiyati: 10 }] });
    assert.equal(teslim.status, 201);
    assert.equal((await admin.post(`/api/siparisler/${siparis.id}/kapat`, {})).status, 400);
    const kapandi = await admin.post(`/api/siparisler/${siparis.id}/kapat`, { gerekce: 'depo_gonderemedi' });
    assert.equal(kapandi.data.kapatma_gerekcesi, 'depo_gonderemedi');
    assert.equal(kapandi.data.durum, 'iptal');
    assert.equal((await admin.get('/api/ilaclar/2')).data.stok, ilac.stok + 2);
  } finally {
    await s.kapat();
  }
});
