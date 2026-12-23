// Para–stok mutabakatı: her fatura yolunun sonunda stok, parti, tedarikçi borcu ve birim maliyet birbirini tutar.
// Değişmezler ve bağımsız hesap mutabakatOrtam.js içindedir. Bir test kırılırsa değişmezi gevşetmeyin; yolu düzeltin.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('./mutabakatOrtam');
const { app, ortam, urun, tedarikci, belge, etki, HIC, adim, kaydet, tamam, oku, elle, onayla, xml, foto, stogaAl, geriAl } = M;

test.before(M.kur);
test.after(M.kapat);
test.beforeEach(() => { app.locals.apiSinirlayici.sifirla(); M.kayitlar.clear(); });

// Zor sayılar bir arada: %1/%10/%20/%0 KDV, 3 kutu 10,00, altı ondalıklı fiyat, %3,23 iskonto, mal fazlası, bedelsiz satır
const zorSatirlar = () => [
  { u: urun(5), miktar: 3, fiyat: '3.333333', kdv: 10, parti: 'P-1', skt: '2029-06-30' },
  { u: urun(9), miktar: 7, mf: 2, fiyat: '12.345678', iskonto: '3.23', kdv: 20, parti: 'P-2', skt: '2029-07-31' },
  { u: urun(40), miktar: 11, fiyat: '47.19', iskonto: '3.23', kdv: 1 },
  { u: urun(2), miktar: 1, mf: 1, fiyat: '2.05', kdv: 0 }
];

for (const [ad, ac] of [['elle', elle], ['XML', async (b) => tamam(await xml(b), 201).id], ['fotoğraf', async (b) => tamam(await foto(b), 201).id]]) {
  test(`${ad} → onay → Stoğa al → geri al → yeniden al: her adımda tutar, ikinci basış hiçbir şey yazmaz`, async () => {
    const b = belge(tedarikci().id, zorSatirlar());
    const id = await adim('kayıt', () => ac(b));
    kaydet(id, b, 'yok');
    await adim('onay', async () => tamam(await onayla(id)));
    kaydet(id, b, 'stokta');
    const govde = await M.stogaAlGovdesi(id);
    const once = M.anlik();
    await adim('stoğa al', async () => tamam(await ortam.a.post('/api/mal-kabul', govde), 201), (o) => etki(b, { alis: true, once: o }));
    await adim('aynı istek', async () => tamam(await ortam.a.post('/api/mal-kabul', govde), 200));
    await adim('ikinci basış', async () => assert.equal((await stogaAl(id)).status, 409));
    kaydet(id, b, 'yok');
    await geriAl(id).then((r) => tamam(r));
    assert.deepEqual(M.fark(once, M.anlik()), HIC, 'geri alınca her şey önceki hâline döner');
    await adim('ikinci geri alma', async () => assert.equal((await geriAl(id)).status, 409));
    kaydet(id, b, 'stokta');
    await adim('yeniden al', async () => tamam(await stogaAl(id), 201), (o) => etki(b, { alis: true, once: o }));
    assert.equal(tamam(await ortam.a.get(`/api/tedarikciler/${b.ted}/cari`)).bakiye, M.tl(b.toplam));
    assert.equal((await oku(id)).mal_kabul_id > 0, true);
  });
}

const OTOMATIK = { otomatik_stok: true, tedarikci_sor: true };
// Katalogda alış fiyatı olmayan ürünler: otomatik stok, fiyat değişti diye beklemez
const temizSatirlar = () => [
  { u: urun(), miktar: 3, fiyat: '3.333333', kdv: 10, parti: 'P-1', skt: '2029-06-30' },
  { u: urun(), miktar: 7, mf: 2, fiyat: '12.345678', iskonto: '3.23', kdv: 20, parti: 'P-2', skt: '2029-07-31' },
  { u: urun(), miktar: 11, fiyat: '47.19', kdv: 1, parti: 'P-3', skt: '2029-08-31' }
];

for (const [ad, yukle] of [['XML', (b) => xml(b, true)], ['fotoğraf', (b) => foto(b, true)]]) {
  test(`${ad} otomatik stok: yüklenince stok, borç ve maliyet birlikte yazılır; ikinci yükleme hiçbir şey yazmaz`, async () => {
    const b = belge(tedarikci().id, temizSatirlar());
    const r = await adim('otomatik', async () => {
      const y = tamam(await yukle(b), 201);
      assert.ok(y.mal_kabul_id, JSON.stringify([y.stok_bekleme_nedeni, y.uyarilar]));
      return y;
    }, () => etki(b));
    kaydet(r.id, b, 'stokta');
    M.denetle('otomatik');
    await adim('aynı dosya yeniden', () => yukle(b));
    kaydet(r.id, b, 'yok');
    await adim('geri al', async () => tamam(await geriAl(r.id)), () => tersi(etki(b)));
    kaydet(r.id, b, 'stokta');
    await adim('Stoğa al ile yeniden', async () => tamam(await stogaAl(r.id), 201), (o) => etki(b, { alis: true, once: o }));
  });
}
const tersi = (e) => ({ ...e, stok: eksi(e.stok), parti: eksi(e.parti), cari: eksi(e.cari) });
const eksi = (m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, -v]));

test('elle + onayda otomatik stok; onay iki kez basılınca tek kayıt', async () => {
  const b = belge(tedarikci().id, zorSatirlar());
  const id = await elle(b);
  kaydet(id, b, 'stokta');
  await adim('onay', async () => assert.ok(tamam(await onayla(id, OTOMATIK)).mal_kabul_id), () => etki(b));
  await adim('ikinci onay', () => onayla(id, OTOMATIK));
});

test('tedarikçi bilinmiyorsa hiçbir yoldan stok ya da borç yazılmaz; seçilince ikisi birlikte yazılır', async () => {
  const baslik = { ad: 'TANINMAYAN SAĞLIK DEPOSU', vkn: '7999999991' };
  const yeni = () => belge(null, temizSatirlar(), { baslik });
  // XML ve fotoğraf: belge kaydolur, mal beklemede kalır
  for (const yukle of [xml, foto]) {
    const b = yeni();
    const r = await adim('otomatik', async () => tamam(await yukle(b, true), 201));
    kaydet(r.id, b, 'yok');
    assert.equal(r.mal_kabul_id ?? null, null);
    M.denetle('tedarikçisiz');
    await adim('onay soruyor', async () => assert.equal((await onayla(r.id, OTOMATIK)).data.kod, 'tedarikci_secin'));
    await adim('sormadan onay', async () => assert.equal(tamam(await onayla(r.id, { otomatik_stok: true })).mal_kabul_id ?? null, null));
    await adim('Stoğa al', async () => assert.deepEqual([(await stogaAl(r.id)).data.kod], ['tedarikci_secin']));
  }
  const b = yeni();
  const id = await elle(b);
  kaydet(id, b, 'yok');
  await adim('elle', async () => tamam(await onayla(id)));
  await adim('elle Stoğa al', async () => assert.equal((await stogaAl(id)).data.kod, 'tedarikci_secin'));
  b.ted = tedarikci(false).id;
  kaydet(id, b, 'stokta');
  await adim('kart seçildi', async () => tamam(await stogaAl(id, { tedarikci_secimi: { id: b.ted } }), 201), (o) => etki(b, { alis: true, once: o }));
});

test('aynı vergi numarası iki kartta: seçilmeden yazılmaz', async () => {
  const [bir, iki] = [tedarikci(), tedarikci(false)];
  M.db.prepare('UPDATE tedarikciler SET vergi_no = ? WHERE id = ?').run(bir.vkn, iki.id);
  const b = belge(iki.id, temizSatirlar());
  const id = await elle(b);
  kaydet(id, b, 'yok');
  await adim('onay', async () => assert.equal((await onayla(id, OTOMATIK)).data.kod, 'tedarikci_secin'));
  kaydet(id, b, 'stokta');
  await adim('ikinci kart seçildi', async () => assert.ok(tamam(await onayla(id, { ...OTOMATIK, tedarikci_secimi: { id: iki.id } })).mal_kabul_id), () => etki(b));
});

test('okumadan sonra miktar değişince: tutar eski kalırsa stoğa girmez, ekran yeniden hesaplarsa girer', async () => {
  const FT = require('../public/js/faturaTablo');
  const b = belge(tedarikci().id, [{ u: urun(5), miktar: 10, mf: 1, fiyat: '50', iskonto: '3.23', kdv: 10, parti: 'P-9', skt: '2029-06-30' }]);
  const id = tamam(await foto(b), 201).id;
  kaydet(id, b, 'yok');
  const yeni = { ...b, satirlar: [{ ...b.satirlar[0], miktar: 100 }] };
  Object.assign(yeni, (({ net, kdv, toplam }) => ({ net, kdv, toplam }))(belge(b.ted, yeni.satirlar)));
  const govde = M.govde(yeni);
  const [eski] = M.govde(b).kalemler;
  const kaydetOnayla = async (kalem) => ortam.a.put(`/api/faturalar/${id}`, { ...govde, kalemler: [kalem], onayla: true, kontrol_onay: M.KONTROL, ...OTOMATIK, revizyon: await M.rev(id) });
  await adim('tutar eski', async () => assert.equal((await kaydetOnayla({ ...eski, miktar: 100 })).data.mal_kabul_id ?? null, null));
  await adim('Stoğa al da durur', async () => assert.equal((await stogaAl(id)).status, 409));
  // Ekrandaki satır: belgeden okunan tutar, miktar değişince yeniden hesaplanır
  const ekran = FT.satirHesapla(FT.alanDegisti({ ...eski, miktar: '100', _elle: { tutar: 'belge', kdv_tutari: 'belge' }, _ds: {} }, 'miktar'));
  assert.deepEqual([Number(ekran.tutar), Number(ekran.kdv_tutari)], [govde.kalemler[0].tutar, govde.kalemler[0].kdv_tutari]);
  kaydet(id, yeni, 'stokta');
  await adim('düzeltildi', async () => assert.ok(tamam(await kaydetOnayla({ ...eski, miktar: 100, tutar: Number(ekran.tutar), kdv_tutari: Number(ekran.kdv_tutari) })).mal_kabul_id), () => etki(yeni));
});

test('3 kutu 10,00: tutar belgeden gelir, kuruş kaybolmaz', async () => {
  const b = belge(tedarikci().id, [{ u: urun(), miktar: 3, fiyat: '3.33', tutar: '10.00', kdv: 10 }, { u: urun(), miktar: 3, mf: 1, fiyat: '3.33', tutar: '10.00', kdv: 0 }]);
  const id = await elle(b);
  tamam(await onayla(id));
  kaydet(id, b, 'stokta');
  await adim('stoğa al', async () => tamam(await stogaAl(id), 201), (o) => etki(b, { alis: true, once: o }));
});

test('alış fiyatı: bedelsiz satır fiyatı değiştirmez, KDV hariç aktarmada KDV’siz net yazılır, borç yine KDV dahildir', async () => {
  const bedava = belge(tedarikci().id, [{ u: urun(50), miktar: 5, fiyat: '0', kdv: 10 }, { u: urun(50), miktar: 5, fiyat: '20', iskonto: '3.23', kdv: 20 }]);
  const id = await elle(bedava);
  tamam(await onayla(id));
  kaydet(id, bedava, 'stokta');
  await adim('bedelsiz satır', async () => tamam(await stogaAl(id), 201), (o) => etki(bedava, { alis: true, once: o }));

  const b = belge(tedarikci().id, zorSatirlar());
  const id2 = await elle(b);
  tamam(await onayla(id2));
  kaydet(id2, b, 'stokta', { kdvHaric: true });
  await adim('KDV hariç', async () => tamam(await stogaAl(id2, { kdvHaric: true }), 201), (o) => etki(b, { alis: true, kdvHaric: true, once: o }));
});

test('parçalı teslim: her parça kendi payını, son parça kalan kuruşu yazar; parçalar ayrı ayrı geri alınır', async () => {
  const satirlar = [{ u: urun(5), miktar: 7, mf: 2, fiyat: '3.333333', iskonto: '3.23', kdv: 20, parti: 'P-1', skt: '2029-06-30' }, { u: urun(5), miktar: 3, fiyat: '3.333333', kdv: 1 }];
  const b = belge(tedarikci().id, satirlar);
  const id = await elle(b);
  tamam(await onayla(id));
  const parcalar = [[[2, 0], [1, 0]], [[4, 1], [0, 0]], [[1, 1], [2, 0]]];
  const topla = (n) => satirlar.map((_, i) => [0, 1].map((j) => parcalar.slice(0, n).reduce((t, p) => t + p[i][j], 0)));
  const basla = M.anlik();
  const idler = [];
  for (let n = 1; n <= 3; n++) {
    const borc = M.borcPayi(b, topla(n)) - (n > 1 ? M.borcPayi(b, topla(n - 1)) : 0);
    kaydet(id, b, n === 3 ? 'stokta' : 'parcali', { teslim: topla(n), borcSayisi: n, borc: M.borcPayi(b, topla(n)) });
    const govde = await M.stogaAlGovdesi(id, { teslim: parcalar[n - 1] });
    const alinan = satirlar.map((s, i) => parcalar[n - 1][i]);
    idler.push((await adim(`${n}. parça`, async () => tamam(await ortam.a.post('/api/mal-kabul', govde), 201), (o) => {
      const e = etki(b, { teslim: alinan, borc, alis: true, once: o, onceki: parcalar.slice(0, n - 1) });
      if (!alinan[1][0]) delete e.alis[satirlar[1].u];
      return e;
    })).id);
    await adim(`${n}. parça yeniden`, async () => tamam(await ortam.a.post('/api/mal-kabul', govde)));
  }
  for (let n = 3; n >= 1; n--) {
    kaydet(id, b, n === 1 ? 'yok' : 'parcali', { teslim: topla(n - 1), borcSayisi: n - 1, borc: n > 1 ? M.borcPayi(b, topla(n - 1)) : 0 });
    tamam(await ortam.a.post(`/api/mal-kabul/${idler[n - 1]}/geri-al`, { gerekce: 'mutabakat denemesi' }));
    M.denetle(`${n}. parça geri alındı`);
  }
  assert.deepEqual(M.fark(basla, M.anlik()), HIC, 'bütün parçalar geri alınınca başlangıca dönülür');
});

test('aynı anda iki istemci: tek stok girişi, tek borç; aynı anda iki geri alma tek ters kayıt', async () => {
  const iki = await require('./helpers').girisliIstemci(ortam.s.base, 'admin');
  const b = belge(tedarikci().id, zorSatirlar());
  const id = await elle(b);
  tamam(await onayla(id));
  kaydet(id, b, 'stokta');
  const [g1, g2] = [await M.stogaAlGovdesi(id), await M.stogaAlGovdesi(id)];
  await adim('birlikte stoğa al', async () => {
    const r = await Promise.all([ortam.a.post('/api/mal-kabul', g1), iki.post('/api/mal-kabul', g2), iki.post('/api/mal-kabul', g2)]);
    assert.equal(r.filter((x) => x.status === 201).length, 1, JSON.stringify(r.map((x) => x.status)));
  }, (o) => etki(b, { alis: true, once: o }));
  const revizyon = await M.rev(id);
  kaydet(id, b, 'yok');
  const r = await Promise.all([ortam.a, iki].map((c) => c.post(`/api/faturalar/${id}/stok-girisini-geri-al`, { gerekce: 'mutabakat denemesi', revizyon })));
  assert.deepEqual(r.map((x) => x.status).sort(), [200, 409]);
  M.denetle('birlikte geri alma');
  // Onay + otomatik stok da aynı anda iki kez gelebilir
  const c = belge(tedarikci().id, temizSatirlar());
  const cid = await elle(c);
  const rev = await M.rev(cid);
  kaydet(cid, c, 'stokta');
  await adim('birlikte onay', async () => {
    const y = await Promise.all([ortam.a, iki].map((x) => x.put(`/api/faturalar/${cid}`, { onayla: true, kontrol_onay: M.KONTROL, ...OTOMATIK, revizyon: rev })));
    assert.equal(y.filter((x) => x.status === 200).length, 1, JSON.stringify(y.map((x) => x.data)));
  }, () => etki(c));
  // Aynı XML aynı anda iki kez
  const x = belge(tedarikci().id, temizSatirlar());
  const y = await adim('birlikte XML', () => Promise.all([xml(x, true), xml(x, true)]), () => etki(x));
  kaydet(y.find((z) => z.data.mal_kabul_id).data.id, x, 'stokta');
  M.denetle('birlikte XML');
});

test('iki şube: mal ve borç yalnız faturanın şubesine yazılır', async () => {
  const sube = M.ekle("INSERT INTO subeler (ad) VALUES ('Mutabakat Deneme Şubesi')");
  const b = belge(tedarikci().id, temizSatirlar());
  const id = await elle(b);
  tamam(await onayla(id));
  kaydet(id, b, 'stokta');
  await adim('1. şube', async () => tamam(await stogaAl(id), 201), (o) => etki(b, { alis: true, once: o }));
  const c = { ...belge(b.ted, b.satirlar) };
  const eskiSube = M.db.prepare("SELECT sube_id AS s FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().s;
  const subeYaz = (s) => M.db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'eczaci'").run(s);
  subeYaz(sube);
  try {
    const cid = await elle(c);
    kaydet(cid, c, 'stokta', { sube });
    await adim('2. şube', async () => assert.ok(tamam(await onayla(cid, OTOMATIK)).mal_kabul_id), () => etki(c, { sube }));
    await adim('başka şubenin faturası', async () => assert.equal((await ortam.a.get(`/api/faturalar/${id}/mal-kabul-onizleme`)).status, 404));
    kaydet(cid, c, 'yok');
    await adim('2. şube geri al', async () => tamam(await geriAl(cid)), () => tersi(etki(c, { sube })));
  } finally { subeYaz(eskiSube); }
});
