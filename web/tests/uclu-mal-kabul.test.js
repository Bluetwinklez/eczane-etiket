const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

function denemeFaturasi(ilacId, miktar, mf, durum = 'onaylandi') {
  const id = Number(db.prepare("INSERT INTO faturalar(sube_id, kaynak, durum, fatura_no) VALUES (1, 'elle', ?, 'DNM-07')").run(durum).lastInsertRowid);
  const kalemId = Number(db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, kdv_orani, ilac_id)
    VALUES (?, 1, 'Deneme Urun 1', ?, ?, 20, 0, ?)`).run(id, miktar, mf, ilacId).lastInsertRowid);
  return { id, kalemId };
}

test('100 kutunun 95 tesliminde ücretli eksik ve fiyat farkı ayrı gösterilir', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { id } = denemeFaturasi(1, 100, 0);
  const { data: siparis } = await e.post('/api/siparisler', {
    tedarikci_id: 1, kalemler: [{ ilac_id: 1, istenen_adet: 100, tahmini_birim_fiyat: 18 }]
  });
  const teslim = await e.post('/api/mal-kabul', {
    siparis_id: siparis.id, fatura_id: id, kalemler: [{ ilac_id: 1, adet: 95, alis_fiyati: 20 }]
  });
  assert.equal(teslim.status, 201);
  const [ozet] = (await e.get(`/api/mal-kabul/uclu?siparis_id=${siparis.id}&fatura_id=${id}`)).data.kalemler;
  assert.equal(ozet.kalan, 5);
  assert.deepEqual(ozet.fatura_eksik, { adet: 5, mf: 0 });
  assert.deepEqual(ozet.fatura_fazla, { adet: 0, mf: 0 });
  assert.equal(ozet.fiyat_farki, 2);
});

test('TEST 5: son MF kutusu ayrı teslimle kapanır ve aynı seri yeniden stok yazmaz', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { data: ilac } = await e.get('/api/ilaclar/1');
  const { id, kalemId } = denemeFaturasi(ilac.id, 10, 1);
  const { data: siparis } = await e.post('/api/siparisler', {
    tedarikci_id: 1, kalemler: [{ ilac_id: ilac.id, istenen_adet: 10 }]
  });
  const karekod = (seri, lot) => `(01)${ilac.barkod.padStart(14, '0')}(21)${seri}(17)291231(10)${lot}`;
  const teslim = (adet, mf, kodlar) => e.post('/api/mal-kabul', {
    siparis_id: siparis.id, fatura_id: id,
    kalemler: [{ ilac_id: ilac.id, fatura_kalem_id: kalemId, adet, mf, alis_fiyati: 20, karekodlar: kodlar }]
  });
  const seri = karekod('DNM071', 'DENEME-A');
  const ilk = await teslim(10, 0, [seri, ...Array.from({ length: 9 }, (_, i) => karekod(`DNM07A${i}`, 'DENEME-A'))]);
  assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
  const adres = `/api/mal-kabul/uclu?siparis_id=${siparis.id}&fatura_id=${id}`;
  const ara = (await e.get(adres)).data;
  assert.equal(ara.durum, 'kismi_teslim');
  assert.equal(ara.kalemler[0].kalan, 1);
  assert.deepEqual(ara.kalemler[0].fatura_eksik, { adet: 0, mf: 1 });
  assert.equal((await teslim(0, 1, [seri])).status, 409);
  assert.equal((await e.get('/api/ilaclar/1')).data.stok, ilac.stok + 10);
  const kayit = (await e.get(`/api/mal-kabul/${ilk.data.id}`)).data;
  const onizleme = (await e.get(`/api/faturalar/${id}/mal-kabul-onizleme`)).data;
  assert.deepEqual([onizleme.satirlar[0].fatura_kalem_id, onizleme.satirlar[0].teslim], [kalemId, { adet: 10, mf: 0 }]);
  assert.equal(onizleme.satirlar[0].ilac_adi, ilac.ad);
  const son = await teslim(0, 1, [karekod('DNM07MF', 'DENEME-B')]);
  assert.equal(son.status, 201, JSON.stringify(son.data));
  assert.equal((await e.get(adres)).data.durum, 'teslim_alindi');
  assert.equal((await e.get(adres)).data.kalemler[0].kalan, 0);
  assert.deepEqual((await e.get(`/api/mal-kabul/${ilk.data.id}`)).data, kayit);
  assert.equal((await e.get('/api/ilaclar/1')).data.stok, ilac.stok + 11);
  const [kalem] = son.data.kalemler;
  assert.equal(kalem.fatura_kalem_id, kalemId);
  assert.equal(kalem.parti_no, 'DENEME-B');
  assert.ok(kalem.parti_id);
  assert.equal(db.prepare('SELECT mal_kabul_kalem_id FROM karekod_hareketleri WHERE seri_no = ?').get('DNM07MF').mal_kabul_kalem_id, kalem.id);
  assert.equal((await e.get(`/api/faturalar/${id}`)).data.cari.tutar, 200);
});

test('onaysız faturanın açık ve belge kimliğiyle bulunan bağlantıları stok ve cari yazmaz', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { id } = denemeFaturasi(1, 2, 0, 'okundu');
  const tarih = '2026-11-20';
  const vkn = '1234567890';
  db.prepare('UPDATE faturalar SET tarih = ?, tedarikci_vkn = ? WHERE id = ?').run(tarih, vkn, id);
  const tedarikci = Number(db.prepare("INSERT INTO tedarikciler(firma_adi, vergi_no) VALUES ('Deneme Depo 7', ?)").run(vkn).lastInsertRowid);
  const govde = { tedarikci_id: tedarikci, kalemler: [{ ilac_id: 1, adet: 2, alis_fiyati: 20 }] };
  const stok = (await e.get('/api/ilaclar/1')).data.stok;
  for (const bag of [{ fatura_id: id }, { fatura_no: 'DNM-07', fatura_tarihi: tarih }]) {
    const yanit = await e.post('/api/mal-kabul', { ...govde, ...bag });
    assert.equal(yanit.status, 409);
    assert.equal(yanit.data.kod, 'fatura_onaysiz');
  }
  assert.equal((await e.get('/api/ilaclar/1')).data.stok, stok);
  assert.equal(db.prepare('SELECT COUNT(*) AS adet FROM tedarikci_hareketleri WHERE tedarikci_id = ?').get(tedarikci).adet, 0);
  assert.equal((await e.post('/api/mal-kabul', govde)).status, 201);
  assert.equal((await e.get('/api/ilaclar/1')).data.stok, stok + 2);
});

test('siparişsiz faturada aynı miktarlı iki teslim ayrı kaydedilir, yeniden gönderim tek kayıt kalır', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { id, kalemId } = denemeFaturasi(1, 6, 0);
  db.prepare("UPDATE fatura_kalemleri SET parti_no = 'DENEME-07', skt = '2029-12-31' WHERE id = ?").run(kalemId);
  const farkliSatir = denemeFaturasi(2, 6, 0).kalemId;
  const govde = { tedarikci_id: 1, fatura_id: id, kalemler: [{ ilac_id: 1, fatura_kalem_id: kalemId, adet: 3, alis_fiyati: 20 }] };
  assert.equal((await e.post('/api/mal-kabul', { ...govde, kalemler: [{ ...govde.kalemler[0], fatura_kalem_id: farkliSatir }] })).status, 400);
  const teslim = (karakter) => e.post('/api/mal-kabul', { ...govde, teslim_istek_anahtari: karakter.repeat(32) });
  const ilk = await teslim('a');
  assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
  assert.deepEqual([ilk.data.kalemler[0].parti_no, ilk.data.kalemler[0].skt], ['DENEME-07', '2029-12-31']);
  const tekrar = await teslim('a');
  assert.equal(tekrar.status, 200, JSON.stringify(tekrar.data));
  assert.equal(tekrar.data.id, ilk.data.id);
  assert.equal(tekrar.data.tekrar, true);
  const ara = (await e.get(`/api/faturalar/${id}`)).data;
  assert.equal(ara.mal_kabul_id, null);
  assert.equal(ara.cari.tutar, 60);
  assert.equal((await e.get(`/api/mal-kabul/uclu?fatura_id=${id}`)).data.kalemler[0].kalan, 3);
  const son = await teslim('b');
  assert.equal(son.status, 201, JSON.stringify(son.data));
  const sonuc = (await e.get(`/api/faturalar/${id}`)).data;
  assert.equal(sonuc.mal_kabul_id, son.data.id);
  assert.equal(sonuc.cari.tutar, 120);
  assert.equal(db.prepare('SELECT COUNT(*) AS adet FROM mal_kabulleri WHERE fatura_id = ?').get(id).adet, 2);
});

test('eskiden kapatılmış siparişin MF kalanı eski teslim satırını değiştirmeden alınır', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { id } = denemeFaturasi(1, 10, 1);
  const { data: siparis } = await e.post('/api/siparisler', {
    tedarikci_id: 1, kalemler: [{ ilac_id: 1, istenen_adet: 10 }]
  });
  db.prepare("UPDATE siparisler SET durum = 'teslim_alindi' WHERE id = ?").run(siparis.id);
  db.prepare('UPDATE siparis_kalemleri SET teslim_alinan = 10 WHERE siparis_id = ?').run(siparis.id);
  db.prepare('UPDATE faturalar SET siparis_id = ? WHERE id = ?').run(siparis.id, id);
  const onceki = db.prepare('INSERT INTO mal_kabulleri (sube_id, siparis_id, fatura_id, tedarikci_id) VALUES (1, ?, ?, 1)')
    .run(siparis.id, id).lastInsertRowid;
  const kalem = db.prepare(`INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet)
    VALUES (?, 1, 10, 0, 20, 20)`).run(onceki).lastInsertRowid;
  const son = await e.post('/api/mal-kabul', { fatura_id: id, kalemler: [{ ilac_id: 1, adet: 0, mf: 1, alis_fiyati: 0 }] });
  assert.equal(son.status, 201, JSON.stringify(son.data));
  assert.equal(db.prepare('SELECT fatura_kalem_id FROM mal_kabul_kalemleri WHERE id = ?').get(kalem).fatura_kalem_id, null);
  assert.equal((await e.get(`/api/faturalar/${id}`)).data.mal_kabul_id, son.data.id);
});

test('faturasız siparişte sayaç sınırı üzerindeki fiziksel miktar fazla gösterilir', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { data: siparis } = await e.post('/api/siparisler', {
    tedarikci_id: 1, kalemler: [{ ilac_id: 1, istenen_adet: 5 }]
  });
  const kabul = await e.post('/api/mal-kabul', { siparis_id: siparis.id, kalemler: [{ ilac_id: 1, adet: 6, mf: 1, alis_fiyati: 20 }] });
  assert.equal(kabul.status, 201);
  const [ozet] = (await e.get(`/api/mal-kabul/uclu?siparis_id=${siparis.id}`)).data.kalemler;
  assert.equal(ozet.siparis_fazla, 1);
  assert.deepEqual(ozet.teslim, { adet: 6, mf: 1 });
  assert.deepEqual(ozet.farklar, ['fazla']);
});

test('teslimde elle eşleştirilen fatura satırı sonraki kabullerde aynı ürünü kullanır', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { id, kalemId } = denemeFaturasi(null, 2, 0);
  const teslim = (ilac_id, anahtar) => e.post('/api/mal-kabul', {
    fatura_id: id, tedarikci_id: 1, teslim_istek_anahtari: anahtar.repeat(32),
    kalemler: [{ ilac_id, fatura_kalem_id: kalemId, adet: 1, alis_fiyati: 20 }]
  });
  const [eslesmeyen] = (await e.get(`/api/mal-kabul/uclu?fatura_id=${id}`)).data.kalemler;
  assert.deepEqual(eslesmeyen.fatura_kalem_ids, [kalemId]);
  assert.equal((await teslim(1, 'a')).status, 201);
  const [ozet] = (await e.get(`/api/mal-kabul/uclu?fatura_id=${id}`)).data.kalemler;
  assert.deepEqual([ozet.ilac_id, ozet.fatura_teslim.adet, ozet.kalan], [1, 1, 1]);
  const [satir] = (await e.get(`/api/faturalar/${id}/mal-kabul-onizleme`)).data.satirlar;
  assert.equal(satir.ilac_id, 1);
  assert.equal((await teslim(2, 'b')).status, 400);
  assert.equal((await teslim(1, 'b')).status, 201);
});

test('eski kabulün lotu aynı ürünün doğru fatura satırından düşülür', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { id, kalemId } = denemeFaturasi(1, 1, 0);
  db.prepare("UPDATE fatura_kalemleri SET parti_no = 'DENEME-A' WHERE id = ?").run(kalemId);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, ilac_id, urun_adi, miktar, birim_fiyat, kdv_orani, parti_no)
    VALUES (?, 2, 1, 'Deneme Urun 1', 1, 20, 0, 'DENEME-B')`).run(id);
  const onceki = db.prepare('INSERT INTO mal_kabulleri (sube_id, fatura_id, tedarikci_id) VALUES (1, ?, 1)').run(id).lastInsertRowid;
  db.prepare(`INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, alis_fiyati, birim_maliyet, parti_no)
    VALUES (?, 1, 1, 20, 20, 'DENEME-B')`).run(onceki);
  const onizleme = await e.get(`/api/faturalar/${id}/mal-kabul-onizleme`);
  assert.equal(onizleme.status, 200);
  assert.deepEqual(onizleme.data.satirlar.map((satir) => satir.teslim.adet), [0, 1]);
  const teslim = (parti_no) => e.post('/api/mal-kabul', {
    fatura_id: id, kalemler: [{ ilac_id: 1, adet: 1, alis_fiyati: 20, parti_no }]
  });
  assert.equal((await teslim('DENEME-B')).status, 409);
  const son = await teslim('DENEME-A');
  assert.equal(son.status, 201);
  assert.equal(son.data.kalemler[0].fatura_kalem_id, kalemId);
});

test('sonradan gelen MF, eski kabulün maliyetini değiştirmeden ürün alış maliyetine yansır', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { id } = denemeFaturasi(1, 10, 1);
  const teslim = (adet, mf) => e.post('/api/mal-kabul', {
    fatura_id: id, tedarikci_id: 1, kalemler: [{ ilac_id: 1, adet, mf, alis_fiyati: 20 }]
  });
  const ilk = await teslim(10, 0);
  assert.equal(ilk.status, 201);
  assert.equal((await e.get('/api/ilaclar/1')).data.alis_fiyati, 20);
  const son = await teslim(0, 1);
  assert.equal(son.status, 201);
  assert.equal((await e.get('/api/ilaclar/1')).data.alis_fiyati, 18.18);
  assert.equal((await e.get(`/api/mal-kabul/${ilk.data.id}`)).data.kalemler[0].birim_maliyet, 20);
  assert.equal((await e.get(`/api/faturalar/${id}`)).data.cari.tutar, 200);
});

test('siparişin tedarikçisiyle eşleşen onaysız fatura örtük bağlantıda da stoğa alınmaz', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { id } = denemeFaturasi(1, 1, 0, 'okundu');
  const tarih = '2026-11-21';
  const vkn = '1234567891';
  db.prepare('UPDATE faturalar SET tarih = ?, tedarikci_vkn = ? WHERE id = ?').run(tarih, vkn, id);
  const tedarikci = Number(db.prepare("INSERT INTO tedarikciler(firma_adi, vergi_no) VALUES ('Deneme Depo 8', ?)").run(vkn).lastInsertRowid);
  const { data: siparis } = await e.post('/api/siparisler', {
    tedarikci_id: tedarikci, kalemler: [{ ilac_id: 1, istenen_adet: 1 }]
  });
  const yanit = await e.post('/api/mal-kabul', {
    siparis_id: siparis.id, fatura_no: 'DNM-07', fatura_tarihi: tarih,
    kalemler: [{ ilac_id: 1, adet: 1, alis_fiyati: 20 }]
  });
  assert.deepEqual([yanit.status, yanit.data.kod], [409, 'fatura_onaysiz']);
  assert.equal(db.prepare('SELECT COUNT(*) AS adet FROM mal_kabulleri WHERE siparis_id = ?').get(siparis.id).adet, 0);
});

test('fatura karşılaştırması arşivle aynı şube sınırını uygular', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { id } = denemeFaturasi(1, 3, 0);
  const sube = db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Sube 7')").run().lastInsertRowid;
  db.prepare('UPDATE faturalar SET sube_id = ? WHERE id = ?').run(sube, id);
  assert.equal((await e.get(`/api/faturalar/${id}/mal-kabul-onizleme`)).status, 404);
  const yanit = await e.get(`/api/mal-kabul/uclu?fatura_id=${id}`);
  assert.equal(yanit.status, 404);
  assert.deepEqual(yanit.data, { error: 'Fatura bulunamadı' });
});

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
    const teslim = await admin.post('/api/mal-kabul', { siparis_id: siparis.id, alis_dususu_onay: true, kalemler: [{ ilac_id: ilac.id, adet: 2, alis_fiyati: 10 }] });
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

test('kısmi teslim alınan faturanın ayrıntısı bağlı mal kabul kimliğini ve cari durumunu döndürür', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { id, kalemId } = denemeFaturasi(1, 4, 0);
  const teslim = await e.post('/api/mal-kabul', {
    tedarikci_id: 1, fatura_id: id,
    kalemler: [{ ilac_id: 1, fatura_kalem_id: kalemId, adet: 2, alis_fiyati: 20 }]
  });
  assert.equal(teslim.status, 201, JSON.stringify(teslim.data));
  const fatura = (await e.get(`/api/faturalar/${id}`)).data;
  assert.equal(fatura.mal_kabul_id, null);
  assert.equal(fatura.bagli_mal_kabul_id, teslim.data.id);
  assert.equal(fatura.cari.tutar, 40);
});

test('tam teslimde ağ zaman aşımı sonrası aynı anahtarla yeniden deneme 409 yerine aynı sonucu döndürür', async (t) => {
  const s = await sunucuBaslat();
  t.after(() => s.kapat());
  const e = await girisliIstemci(s.base, 'admin');
  const { id, kalemId } = denemeFaturasi(1, 2, 0);
  const govde = { tedarikci_id: 1, fatura_id: id, teslim_istek_anahtari: 'c'.repeat(32), kalemler: [{ ilac_id: 1, fatura_kalem_id: kalemId, adet: 2, alis_fiyati: 20 }] };
  const ilk = await e.post('/api/mal-kabul', govde);
  assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
  const tekrar = await e.post('/api/mal-kabul', govde);
  assert.equal(tekrar.status, 200, JSON.stringify(tekrar.data));
  assert.equal(tekrar.data.id, ilk.data.id);
  assert.equal(db.prepare('SELECT COUNT(*) AS adet FROM mal_kabulleri WHERE fatura_id = ?').get(id).adet, 1);
  // Anahtarsız ikinci gönderim yine mükerrer sayılır
  const anahtarsiz = { ...govde, teslim_istek_anahtari: undefined };
  assert.equal((await e.post('/api/mal-kabul', anahtarsiz)).status, 409);
});
