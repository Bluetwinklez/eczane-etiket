// Para–stok mutabakatı, ikinci bölüm: sonradan bağlama, iptal, iade, fiyat farkı, döviz, toplu onay, ödeme ve faturasız kapı.
// Ortak denetçi ve değişmezler: mutabakatOrtam.js
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('./mutabakatOrtam');
const { app, ortam, db, urun, tedarikci, belge, etki, HIC, adim, kaydet, tamam, elle, onayla, xml, stogaAl, geriAl, tl } = M;

test.before(M.kur);
test.after(M.kapat);
test.beforeEach(() => { app.locals.apiSinirlayici.sifirla(); M.kayitlar.clear(); });

const satirlar = () => [
  { u: urun(5), miktar: 3, fiyat: '3.333333', kdv: 10, parti: 'P-1', skt: '2029-06-30' },
  { u: urun(9), miktar: 7, mf: 2, fiyat: '12.345678', iskonto: '3.23', kdv: 20, parti: 'P-2', skt: '2029-07-31' }
];
const onayli = async (b) => { const id = await elle(b); tamam(await onayla(id)); return id; };
const islet = async (id, ted) => ortam.a.post(`/api/faturalar/${id}/tedarikci-hesabina-isle`, { revizyon: await M.rev(id), tedarikci_id: ted });
const tersle = async (id) => ortam.a.post(`/api/faturalar/${id}/ters-islem`, { gerekce: 'mutabakat denemesi', revizyon: await M.rev(id) });

test('önce mal, sonra fatura: bağlama stoğu artırmaz, borcu faturaya eşitler; geri alma önceki hâle döner', async () => {
  const b = belge(tedarikci().id, satirlar());
  const giris = await adim('faturasız giriş', async () => tamam(await ortam.a.post('/api/mal-kabul', { tedarikci_id: b.ted, alis_dususu_onay: true,
    kalemler: b.satirlar.map((s) => ({ ilac_id: s.u, adet: s.miktar, mf: s.mf || 0, alis_fiyati: 7, parti_no: s.parti, skt: s.skt })) }), 201), () => {
    const e = etki(b, { borc: 0 });
    return { ...e, cari: { [`${b.ted}/1`]: 7000 }, alis: { [b.satirlar[0].u]: 700, [b.satirlar[1].u]: 544 } };
  });
  const once = M.anlik();
  const id = await onayli(b);
  kaydet(id, b, 'yok');
  M.denetle('bağlamadan önce');
  const bagla = async () => ortam.a.post(`/api/mal-kabul/${giris.id}/faturaya-bagla`, { fatura_id: id, revizyon: await M.rev(id), alis_dususu_onay: true });
  kaydet(id, b, 'stokta', { baglandi: true });
  await adim('bağla', async () => tamam(await bagla()), (o) => ({ alis: etki(b, { alis: true, once: o }).alis, cari: { [`${b.ted}/1`]: Number(b.toplam) - 7000 } }));
  await adim('yeniden bağla', async () => assert.equal(tamam(await bagla()).tekrar, true));
  await adim('Stoğa al artık durur', async () => assert.equal((await stogaAl(id)).status, 409));
  kaydet(id, b, 'yok');
  tamam(await geriAl(id));
  assert.deepEqual(M.fark(once, M.anlik()), HIC, 'bağlantı kalkınca önceki hâl');
  M.denetle('bağlantı kaldırıldı');
  kaydet(id, b, 'stokta', { baglandi: true });
  tamam(await bagla());
  M.denetle('yeniden bağlandı');
});

test('bağlama: aynı vergi numarası iki kartta kayıtlıysa sorulmadan hiçbirine borç yazılmaz', async () => {
  const [bir, iki] = [tedarikci(), tedarikci(false)];
  db.prepare('UPDATE tedarikciler SET vergi_no = ? WHERE id = ?').run(bir.vkn, iki.id);
  const b = belge(iki.id, satirlar());
  const giris = tamam(await ortam.a.post('/api/mal-kabul', { alis_dususu_onay: true, kalemler: b.satirlar.map((s) => ({ ilac_id: s.u, adet: s.miktar, mf: s.mf || 0, alis_fiyati: 7, parti_no: s.parti, skt: s.skt })) }), 201);
  const id = await onayli(b);
  kaydet(id, b, 'yok');
  const bagla = async (ek) => ortam.a.post(`/api/mal-kabul/${giris.id}/faturaya-bagla`, { fatura_id: id, revizyon: await M.rev(id), alis_dususu_onay: true, ...ek });
  await adim('seçilmeden', async () => assert.equal((await bagla()).data.kod, 'tedarikci_secin'));
  kaydet(id, b, 'stokta', { baglandi: true });
  await adim('ikinci kart seçildi', async () => tamam(await bagla({ tedarikci_secimi: { id: iki.id } })), (o) => ({ alis: etki(b, { alis: true, once: o }).alis, cari: etki(b).cari }));
});

test('Mal Kabul ekranından arşivsiz e-Fatura: tedarikçi bilinmiyorsa stok da borç da yazılmaz', async () => {
  const ted = tedarikci();
  const b = belge(ted.id, satirlar());
  const govde = (ek) => ({ fatura_no: b.no, fatura_tarihi: b.tarih, fatura_odenecek: tl(b.toplam), alis_dususu_onay: true,
    kalemler: b.satirlar.map((s) => ({ ilac_id: s.u, adet: s.miktar, mf: s.mf || 0, alis_fiyati: Number(M.satirHesabi(s).dahil) / 100 / s.miktar, parti_no: s.parti, skt: s.skt })), ...ek });
  await adim('tanınmayan satıcı', async () => assert.equal((await ortam.a.post('/api/mal-kabul', govde({ tedarikci_vkn: '7999999992' }))).status, 409));
  await adim('kart seçilince', async () => tamam(await ortam.a.post('/api/mal-kabul', govde({ tedarikci_id: ted.id, tedarikci_vkn: ted.vkn })), 201), (o) => etki(b, { alis: true, once: o }));
  await adim('aynı belge yeniden', async () => assert.equal((await ortam.a.post('/api/mal-kabul', govde({ tedarikci_id: ted.id, tedarikci_vkn: ted.vkn }))).status, 409));
});

test('iptal: stoktaki fatura iptal edilemez; geri alınınca edilir ve iptalli fatura hiçbir yoldan yazılmaz', async () => {
  const b = belge(tedarikci().id, satirlar());
  const id = await onayli(b);
  kaydet(id, b, 'stokta');
  await adim('stoğa al', async () => tamam(await stogaAl(id), 201), (o) => etki(b, { alis: true, once: o }));
  const iptal = async () => ortam.a.post(`/api/faturalar/${id}/iptal`, { gerekce: 'mutabakat denemesi', revizyon: await M.rev(id) });
  const govde = await M.stogaAlGovdesi(id);
  await adim('stoktayken iptal', async () => assert.equal((await iptal()).status, 409));
  kaydet(id, b, 'yok');
  tamam(await geriAl(id));
  await adim('iptal', async () => tamam(await iptal()));
  await adim('ikinci iptal', async () => assert.equal((await iptal()).status, 409));
  await adim('iptalli Stoğa al', async () => assert.equal((await ortam.a.post('/api/mal-kabul', { ...govde, teslim_istek_anahtari: 'a'.repeat(32) })).status, 409));
  // İptali geri alma bu sürümde yoksa atlanır; geldiğinde aynı değişmezler kendiliğinden denetlenir
  const geri = async () => ortam.a.post(`/api/faturalar/${id}/iptali-geri-al`, { gerekce: 'mutabakat denemesi', revizyon: await M.rev(id) });
  const r = await adim('iptali geri al', geri);
  if (r.status === 404) return;
  tamam(r);
  await adim('ikinci kez', async () => assert.equal((await geri()).status, 409));
  kaydet(id, b, 'stokta');
  await adim('yeniden stoğa al', async () => tamam(await stogaAl(id), 201), (o) => etki(b, { alis: true, once: o }));
});

test('iade, fiyat farkı: yalnız cari değişir, tek kez yazılır, ters kayıt sıfırlar; stoğa girmez', async () => {
  const ted = tedarikci().id;
  const asil = belge(ted, satirlar());
  const asilId = await onayli(asil);
  kaydet(asilId, asil, 'stokta');
  tamam(await stogaAl(asilId), 201);
  M.denetle('asıl fatura');
  const ff = (yon) => (b) => ({ fiyat_farki_yonu: yon, fiyat_farki_matrah: tl(b.net), fiyat_farki_kdv: tl(b.kdv), fiyat_farki_toplam: tl(b.toplam) });
  for (const [tur, isaret, ek] of [['iade', -1, () => ({ iade_nedeni: 'fiyat_uyusmazligi' })], ['fiyat_farki', 1, ff('borc_artiran')], ['fiyat_farki', -1, ff('borc_azaltan')]]) {
    const b = belge(ted, asil.satirlar.map((s) => ({ ...s, miktar: 1, mf: 0 })), { tur });
    b.ek = { ...ek(b), belge_turu: tur };
    const id = await onayli(b);
    const ad = `${tur} ${isaret}`;
    const borc = isaret * Number(b.toplam);
    kaydet(id, b, 'yok');
    await adim(`${ad} stoğa girmez`, async () => {
      assert.equal((await ortam.a.get(`/api/faturalar/${id}/mal-kabul-onizleme`)).status, 409);
      assert.equal((await ortam.a.post('/api/mal-kabul', { fatura_id: id, tedarikci_id: ted, kalemler: [{ ilac_id: b.satirlar[0].u, adet: 1, alis_fiyati: 3 }] })).status, 409);
    });
    kaydet(id, b, 'cari', { borc });
    await adim(`${ad} işle`, async () => tamam(await islet(id, ted), 201), { cari: { [`${ted}/1`]: borc } });
    await adim(`${ad} yeniden`, async () => assert.equal((await islet(id, ted)).status, 409));
    kaydet(id, b, 'yok');
    await adim(`${ad} ters`, async () => tamam(await tersle(id), 201), { cari: { [`${ted}/1`]: -borc } });
    await adim(`${ad} ikinci ters`, async () => assert.equal((await tersle(id)).status, 409));
  }
  const x = belge(ted, asil.satirlar.map((s) => ({ ...s, miktar: 1, mf: 0 })), { tur: 'iade' });
  const r = await adim('iade XML otomatik stok istese de', async () => tamam(await xml(x, true), 201));
  kaydet(r.id, x, 'yok');
  M.denetle('iade XML');
});

test('dövizli fatura: TL’ye çevrilmeden hiçbir yoldan yazılmaz', async () => {
  const b = belge(tedarikci().id, satirlar(), { para: 'USD' });
  const id = await adim('elle', () => onayli(b));
  kaydet(id, b, 'yok');
  await adim('onay', async () => assert.equal((await onayla(id, { otomatik_stok: true })).data.mal_kabul_id ?? null, null));
  await adim('stoğa al', async () => assert.equal((await stogaAl(id)).data.kod, 'fatura_doviz'));
  const x = belge(b.ted, satirlar(), { para: 'EUR' });
  const r = await adim('XML', async () => tamam(await xml(x, true), 201));
  kaydet(r.id, x, 'yok');
  M.denetle('döviz XML');
});

test('toplu onay: temizler stok ve borcuyla yazılır, sorunlu olan hiçbir şey yazmaz, ikinci çalıştırma etkisizdir', async () => {
  const T = require('../public/js/views/faturaTopluOnay');
  const api = { get: async (u) => tamam(await ortam.a.get(u)), put: async (u, v) => {
    const r = await ortam.a.put(u, v);
    if (r.status >= 400) throw Object.assign(new Error(r.data.error), { status: r.status, data: r.data });
    return r.data;
  } };
  const temiz = [];
  for (let i = 0; i < 3; i++) temiz.push(belge(tedarikci().id, [{ u: urun(), miktar: 3 + i, mf: 1, fiyat: '3.333333', kdv: [1, 10, 20][i] }]));
  const bilinmeyen = belge(null, [{ u: urun(), miktar: 2, fiyat: '5', kdv: 10 }], { baslik: { ad: 'TANINMAYAN TOPLU DEPO', vkn: '7999999993' } });
  const kayit = [];
  for (const b of [...temiz, bilinmeyen]) kayit.push([await elle(b), b]);
  const liste = tamam(await ortam.a.get('/api/faturalar'));
  const secim = kayit.map(([id]) => T.ozetBilgi(liste.find((f) => f.id === id)));
  for (const [id, b] of kayit) kaydet(id, b, b === bilinmeyen ? 'yok' : 'stokta');
  await adim('toplu', async () => {
    const r = await T.calistir(api, secim, { stok: true });
    assert.deepEqual(r.slice(0, 3).map((x) => x.tur), ['stok', 'stok', 'stok'], JSON.stringify(r));
    assert.notEqual(r[3].tur, 'stok');
  }, () => temiz.map((b) => etki(b)).reduce((a, e) => ({ stok: { ...a.stok, ...e.stok }, parti: { ...a.parti, ...e.parti }, cari: { ...a.cari, ...e.cari }, alis: {} })));
  await adim('ikinci kez', () => T.calistir(api, secim, { stok: true }));
});

test('ödeme: borcu bir kez düşer; ödenmiş fatura geri alınamaz, ödeme iptal edilince her şey başa döner', async () => {
  const admin = await require('./helpers').girisliIstemci(ortam.s.base, 'admin');
  const b = belge(tedarikci().id, satirlar());
  const id = await onayli(b);
  const once = M.anlik();
  kaydet(id, b, 'stokta');
  await adim('stoğa al', async () => tamam(await stogaAl(id), 201), (o) => etki(b, { alis: true, once: o }));
  const cari = async () => tamam(await ortam.a.get(`/api/tedarikciler/${b.ted}/cari`));
  const borc = (await cari()).acik_faturalar[0];
  const tutar = tl(b.toplam);
  const govde = { tip: 'odeme', tutar, belge_tarihi: '2026-12-02', odeme_sekli: 'nakit', istek_anahtari: 'mutabakat-odeme-0001', tahsisler: [{ fatura_hareket_id: borc.id, tutar }] };
  const o = await adim('öde', async () => tamam(await ortam.a.post(`/api/tedarikciler/${b.ted}/hareketler`, govde), 201), { cari: { [`${b.ted}/1`]: -Number(b.toplam) } });
  await adim('aynı ödeme isteği', () => ortam.a.post(`/api/tedarikciler/${b.ted}/hareketler`, govde));
  assert.equal((await cari()).bakiye, 0);
  await adim('ödenmişken geri alma', async () => assert.equal((await geriAl(id)).status, 409));
  const odemeId = o.id ?? o.hareket?.id;
  await adim('ödemeyi iptal', async () => tamam(await admin.del(`/api/tedarikciler/hareketler/${odemeId}`), 204), { cari: { [`${b.ted}/1`]: Number(b.toplam) } });
  // İkinci iptal aynı yanıtı döner; önemli olan hiçbir şeyin değişmemesidir (adim denetler)
  await adim('ikinci iptal', () => admin.del(`/api/tedarikciler/hareketler/${odemeId}`));
  kaydet(id, b, 'yok');
  tamam(await geriAl(id));
  assert.deepEqual(M.fark(once, M.anlik()), HIC);
  M.denetle('ödeme sonrası geri alma');
});

test('peşin fatura: borç ve ödemesi birlikte yazılır, bakiye değişmez; geri al ve yeniden al aynı kalır', async () => {
  const b = belge(tedarikci().id, satirlar(), { odeme_sekli: 'pesin' });
  const id = await onayli(b);
  for (const n of [1, 2]) {
    kaydet(id, b, 'stokta');
    const once = M.anlik();
    await adim(`${n}. stoğa al`, async () => tamam(await stogaAl(id), 201), (o) => etki(b, { alis: true, once: o, borc: 0 }));
    const odenen = db.prepare(`SELECT COALESCE(SUM(tutar), 0) AS t FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND tip = 'odeme'`).get(b.ted).t;
    assert.equal(M.kurus(odenen), Number(b.toplam), 'ödeme bir kez');
    kaydet(id, b, 'yok');
    tamam(await geriAl(id));
    assert.deepEqual(M.fark(once, M.anlik()), HIC);
    M.denetle(`${n}. geri alma`);
  }
});

test('borç ters kaydı: ikinci kez terslenmez; stok geri alınıp yeniden girilince borç bir kez yazılır', async () => {
  const b = belge(tedarikci().id, satirlar());
  const id = await onayli(b);
  const once = M.anlik();
  tamam(await stogaAl(id), 201);
  // Mal stoktayken borcun terslenmesi, kullanıcının gerekçeyle yaptığı bilinen bir ara durumdur (denetçi bu arada çağrılmaz)
  const stokta = M.anlik();
  tamam(await tersle(id), 201);
  const terslenmis = M.anlik();
  assert.deepEqual(M.fark(stokta, terslenmis), { ...HIC, cari: { [`${b.ted}/1`]: -Number(b.toplam) } });
  assert.equal((await tersle(id)).status, 409);
  assert.equal((await islet(id, b.ted)).status, 409);
  assert.deepEqual(M.fark(terslenmis, M.anlik()), HIC, 'ikinci deneme iz bırakmaz');
  kaydet(id, b, 'yok');
  tamam(await geriAl(id));
  assert.deepEqual(M.fark(once, M.anlik()), HIC, 'stok geri alınınca başlangıç hâli');
  M.denetle('geri alındı');
  kaydet(id, b, 'stokta');
  await adim('yeniden al', async () => tamam(await stogaAl(id), 201), (o) => etki(b, { alis: true, once: o }));
});
