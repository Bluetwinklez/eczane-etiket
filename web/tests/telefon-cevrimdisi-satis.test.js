// Telefonda çevrimdışı satış: tek kimlik, tek kayıt; kampanya fiyatı; kabul edilmeyen kayıt. Veriler sentetiktir.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash, randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let sunucu, eczaci, kasiyer;
let no = 0;
before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
beforeEach(() => {
  require('../server/app').locals.apiSinirlayici.sifirla();
  db.prepare('UPDATE kampanyalar SET aktif = 0').run();
});
after(() => sunucu.kapat());

async function urun(fiyat = 100, ek = {}) {
  const ad = `Sentetik Telefon ${++no}`;
  const r = await eczaci.post('/api/ilaclar', { ad, alis_fiyati: 1, satis_fiyati: fiyat, stok: 20, ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  db.prepare('UPDATE ilac_stok SET stok = 20 WHERE ilac_id = ? AND sube_id = 1').run(r.data.id);
  return r.data.id;
}
const stok = (id) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok;
const adet = (kimlik) => db.prepare('SELECT COUNT(*) AS n FROM satislar WHERE yerel_aktarim_id = ?').get(kimlik).n;
const satisSayisi = () => db.prepare('SELECT COUNT(*) AS n FROM satislar').get().n;
const sepet = (id, n = 1, ek = {}) => ({ kalemler: [{ ilac_id: id, adet: n }], okutulan_partiler: [], odeme_tipi: 'nakit', yerel_aktarim_id: randomUUID(), ...ek });
const gonder = (govde, c = kasiyer) => c.post('/api/satislar', govde, { 'Idempotency-Key': randomUUID() });

test('çevrimiçi deneme ile kuyruktaki kayıt aynı kimlikle gelince satış, stok ve ciro bir kez yazılır', async () => {
  const id = await urun();
  const govde = sepet(id, 2);
  const once = satisSayisi();
  const ilk = await gonder(govde);
  assert.equal(ilk.status, 201);
  const kuyruk = await gonder({ ...govde, cevrimdisi_tutari_kurus: 20000 });
  assert.equal(kuyruk.status, 200, JSON.stringify(kuyruk.data));
  assert.equal(kuyruk.data.tekrar, true);
  assert.equal(kuyruk.data.id, ilk.data.id);
  // Kuyruk önce ulaşıp çevrimiçi istek geç gelirse
  const gec = await gonder(govde);
  assert.equal(gec.status, 409);
  assert.deepEqual([gec.data.kod, gec.data.ayni, gec.data.satis.id], ['satis_kayitli', true, ilk.data.id]);
  assert.equal(satisSayisi(), once + 1);
  assert.equal(stok(id), 18);
});

test('ilk istek sürerken gelen aynı sepet: koşut 12 istekten yalnız biri yazılır', async () => {
  const id = await urun(50);
  const govde = sepet(id, 1);
  const yanitlar = await Promise.all(Array.from({ length: 12 }, (_, i) =>
    gonder(i % 2 ? { ...govde, cevrimdisi_tutari_kurus: 5000 } : govde)));
  assert.equal(yanitlar.filter((r) => r.status === 201).length, 1);
  assert.ok(yanitlar.every((r) => r.status === 201 || r.data.tekrar || (r.data.kod === 'satis_kayitli' && r.data.ayni)));
  assert.equal(adet(govde.yerel_aktarim_id), 1);
  assert.equal(stok(id), 19);
});

test('ilk deneme reddedildiyse aynı kimlikle düzeltilen sepet yazılır', async () => {
  const id = await urun();
  db.prepare('UPDATE ilac_stok SET stok = 1 WHERE ilac_id = ? AND sube_id = 1').run(id);
  const govde = sepet(id, 2);
  assert.equal((await gonder(govde)).status, 400);
  assert.equal(adet(govde.yerel_aktarim_id), 0);
  assert.equal((await gonder({ ...govde, kalemler: [{ ilac_id: id, adet: 1 }], cevrimdisi_tutari_kurus: 10000 })).status, 201);
  assert.equal(stok(id), 0);
});

test('denemeler arasında değişen sepet ikinci satış yazmaz; kayıtlı satışı bildirir, yeni kimlikle ayrı satış olur', async () => {
  const id = await urun();
  const govde = sepet(id, 1);
  const ilk = await gonder(govde);
  const degisen = { ...govde, kalemler: [{ ilac_id: id, adet: 3 }], cevrimdisi_tutari_kurus: 30000 };
  const r = await gonder(degisen);
  assert.equal(r.status, 409);
  assert.deepEqual([r.data.kod, r.data.ayni, r.data.iptal, r.data.satis.id, r.data.satis.toplam_tutar], ['satis_kayitli', false, false, ilk.data.id, 100]);
  assert.deepEqual(r.data.satis.kalemler.map((k) => k.adet), [1]);
  assert.equal(stok(id), 19);
  assert.equal((await gonder({ ...degisen, yerel_aktarim_id: randomUUID() })).status, 201);
  assert.equal(stok(id), 16);
});

test('tutarı farklı ya da iptal edilmiş önceki deneme sessizce başarı sayılmaz', async () => {
  const id = await urun();
  const govde = sepet(id, 1);
  const ilk = await gonder(govde);
  const farkli = await gonder({ ...govde, cevrimdisi_tutari_kurus: 9000 });
  assert.equal(farkli.status, 409);
  assert.equal(farkli.data.ayni, true);
  db.prepare("UPDATE satislar SET iptal_tarihi = datetime('now') WHERE id = ?").run(ilk.data.id);
  const iptal = await gonder({ ...govde, cevrimdisi_tutari_kurus: 10000 });
  assert.equal(iptal.status, 409);
  assert.equal(iptal.data.iptal, true);
});

test('başka kullanıcının kimliğiyle gelen istek kayıtlı satışın içeriğini görmez', async () => {
  const govde = sepet(await urun());
  assert.equal((await gonder(govde)).status, 201);
  const r = await gonder(govde, eczaci);
  assert.equal(r.status, 409);
  assert.equal(r.data.satis, undefined);
  assert.equal(r.data.kod, undefined);
});

test('eski sürümün kuyruğu: eski gövdeyle gönderilir, eski özetle kaydedilmişse tekrar sayılır', async () => {
  const id = await urun();
  const eski = { kalemler: [{ ilac_id: id, adet: 1 }], okutulan_partiler: [], odeme_tipi: 'nakit', yerel_aktarim_id: randomUUID(), cevrimdisi_tutari_kurus: 10000 };
  const ilk = await gonder(eski);
  assert.equal(ilk.status, 201);
  db.prepare('UPDATE satislar SET cevrimdisi_ozet = ? WHERE id = ?').run(createHash('sha256').update(JSON.stringify(eski)).digest('hex'), ilk.data.id);
  const tekrar = await gonder(eski);
  assert.equal(tekrar.status, 200);
  assert.equal(tekrar.data.tekrar, true);
});

test('fiyat değiştiyse başka tutar yazılmaz; yeni tutar yanıtta gelir', async () => {
  const id = await urun();
  const govde = sepet(id, 2, { cevrimdisi_tutari_kurus: 20000 });
  db.prepare('UPDATE ilaclar SET satis_fiyati = 110 WHERE id = ?').run(id);
  const once = satisSayisi();
  const r = await gonder(govde);
  assert.equal(r.status, 409);
  assert.deepEqual([r.data.kod, r.data.yeni_tutar_kurus], ['tutar_degisti', 22000]);
  assert.equal(satisSayisi(), once);
  assert.equal(stok(id), 20);
});

test('telefonun kampanya hesabı kasanınkiyle aynıdır ve bu tutarla satış yazılır', async () => {
  const Kampanya = require('../public/mobil/kampanya-hesap.js');
  const a = await urun(33.35, { kategori: 'IŞIK Bakım' });
  const b = await urun(19.99);
  const ekle = (govde) => eczaci.post('/api/kampanyalar', govde).then((r) => assert.equal(r.status, 201, JSON.stringify(r.data)));
  await ekle({ ad: 'Kategori 15', tip: 'yuzde', hedef_tip: 'kategori', hedef_deger: 'ışık bakım', indirim_yuzdesi: 15 });
  await ekle({ ad: '3 al 2 öde', tip: 'x_al_y_ode', hedef_tip: 'urun', hedef_deger: String(b), al_adet: 3, ode_adet: 2 });
  await ekle({ ad: 'Yarın başlar', tip: 'yuzde', hedef_tip: 'tumu', indirim_yuzdesi: 50, baslangic: yerelGun(1) });
  let r = (await kasiyer.get('/api/ilaclar/degisenler?tam=1&limit=800')).data;
  const urunler = new Map(r.urunler.map((u) => [u.id, u]));
  while (r.devam) {
    r = (await kasiyer.get(`/api/ilaclar/degisenler?tam=1&limit=800&seri=${r.seri}&sonra=${r.sonra}&son_id=${r.son_id}`)).data;
    r.urunler.forEach((u) => urunler.set(u.id, u));
  }
  const { kampanyalar } = (await kasiyer.get(`/api/ilaclar/degisenler?sonra=${r.sonra}&seri=${r.seri}`)).data;
  assert.equal(kampanyalar.length, 3);
  const { sabit, skt } = Kampanya.gundekiler(kampanyalar, yerelGun());
  assert.deepEqual([sabit.length, skt.length], [2, 0]);
  assert.equal(Kampanya.gundekiler(kampanyalar, yerelGun(1)).sabit.length, 3);
  for (const [x, y] of [[1, 1], [2, 3], [3, 7]]) {
    const tutar = Kampanya.sepet([{ ilac: urunler.get(a), adet: x }, { ilac: urunler.get(b), adet: y }], 0, sabit).toplam_tutar;
    const kalemler = [{ ilac_id: a, adet: x }, { ilac_id: b, adet: y }];
    assert.equal((await kasiyer.post('/api/satislar/onizleme', { kalemler })).data.toplam_tutar, tutar);
    assert.equal((await gonder({ ...sepet(a), kalemler, cevrimdisi_tutari_kurus: Math.round(tutar * 100) })).status, 201);
  }
});

test('kasa kapalıyken gönderilen kuyruk ve tekrar yanıtı kasa_kapali bildirir', async () => {
  const id = await urun();
  const govde = sepet(id, 1, { cevrimdisi_tutari_kurus: 10000 });
  const k = await eczaci.post('/api/kasa-kapanislari', { nakit_sayilan: 0 });
  assert.equal(k.status, 201, JSON.stringify(k.data));
  assert.equal((await gonder(govde)).data.kasa_kapali, true);
  assert.equal((await gonder(govde)).data.kasa_kapali, true);
});

// ---- Telefon tarafı: mobil.js içindeki satış ve kuyruk işlevleri ----
const kaynak = fs.readFileSync(path.join(__dirname, '../public/mobil/mobil.js'), 'utf8');
function telefon({ kampanyalar = [], api = async () => ({}) } = {}) {
  let kayitlar = [];
  const c = {
    crypto: globalThis.crypto, Date, navigator: { onLine: false }, cevrimiciMi: false, katalogSonDeneme: 0, api,
    oturum: { kullanici: { id: 7, sube_id: 1 } }, toast() {}, kuyrukRozeti() {}, sayfaAc: (h) => c.sayfalar.push(h), sayfalar: [],
    $: () => null, tl: (n) => n.toFixed(2), esc: String, kapanisUyarisi() {}, kasaKapaliydi: () => c.kapali, kapali: false,
    katalogSahibi: () => '7:1', yerel: () => kayitlar, localStorage: { setItem: (_, v) => { kayitlar = JSON.parse(v); }, removeItem() {} },
    window: { EczamKatalog: { kampanyalar: async () => kampanyalar }, KampanyaHesap: require('../public/mobil/kampanya-hesap.js') },
    post: async () => assert.fail('bağlantı yokken istek atılmamalı')
  };
  vm.createContext(c);
  vm.runInContext(kaynak.slice(kaynak.indexOf("  // Sunucunun günü:"), kaynak.indexOf('  // ---------- Gorunur sekme yoklamasi')) +
    kaynak.slice(kaynak.indexOf('  const KUYRUK ='), kaynak.indexOf('  function kuyrukRozeti()')) +
    '\nglobalThis.sat = mobilSatis; globalThis.bosalt = kuyruguBosalt;', c);
  return { c, kayitlar: () => kayitlar };
}
const kalem = (id, fiyat, n = 1) => ({ ilac: { id, ad: 'Deneme ' + id, satis_fiyati: fiyat }, adet: n });

test('telefon: sepetin kimliği kuyrukta aynen gider; ürün, adet ve kampanyalı tutar kayıtta durur', async () => {
  const t = telefon({ kampanyalar: [{ id: 1, ad: 'On', tip: 'yuzde', hedef_tip: 'urun', hedef_deger: '1', indirim_yuzdesi: 10 }] });
  const govde = sepet(1, 1);
  const s = await t.c.sat(govde, [kalem(1, 100)], { gosterilenKurus: 9000 });
  assert.equal(s.kuyrukta, true);
  const [k] = t.kayitlar();
  assert.equal(k.govde.yerel_aktarim_id, govde.yerel_aktarim_id);
  assert.equal(k.govde.cevrimdisi_tutari_kurus, 9000);
  assert.deepEqual(k.satis, { tutar_kurus: 9000, kalemler: [{ ad: 'Deneme 1', adet: 1 }] });
});

test('telefon: tutarı bilinmeyen ya da ekrandakinden farklı satış kuyruğa girmez', async () => {
  const skt = telefon({ kampanyalar: [{ id: 1, tip: 'yuzde', hedef_tip: 'urun', hedef_deger: '1', indirim_yuzdesi: 10, skt: 1 }] });
  await assert.rejects(skt.c.sat(sepet(1), [kalem(1, 100)]), /Bağlantı gerekir/);
  const bilinmiyor = telefon({ kampanyalar: null });
  await assert.rejects(bilinmiyor.c.sat(sepet(1), [kalem(1, 100)]), /Kampanya bilgisi/);
  const farkli = telefon({ kampanyalar: [{ id: 1, tip: 'yuzde', hedef_tip: 'tumu', indirim_yuzdesi: 10 }] });
  await assert.rejects(farkli.c.sat(sepet(1), [kalem(1, 100)], { gosterilenKurus: 10000 }), { kod: 'tutar_yenilendi' });
  for (const t of [skt, bilinmiyor, farkli]) assert.equal(t.kayitlar().length, 0);
});

test('telefon: ret nedeni kayıtta kalır, oturum ve bağlantı bekleyişi ret sayılmaz, kapalı kasa bildirilir', async () => {
  let yanit = async () => { throw Object.assign(new Error('Satış tutarı değişti.'), { durum: 409, kod: 'tutar_degisti', data: { yeni_tutar_kurus: 11000 } }); };
  const t = telefon({ api: (...a) => yanit(...a) });
  await t.c.sat(sepet(1), [kalem(1, 100)]);
  t.c.cevrimiciMi = true;
  await t.c.bosalt();
  assert.equal(t.kayitlar()[0].yeniden, false);
  assert.deepEqual(t.kayitlar()[0].ret, { kod: 'tutar_degisti', yeni_tutar_kurus: 11000 });
  yanit = async () => { throw Object.assign(new Error('Oturum sona erdi'), { durum: 401 }); };
  await t.c.bosalt();
  assert.equal(t.kayitlar()[0].yeniden, true);
  yanit = async () => ({ id: 5, toplam_tutar: 100, kasa_kapali: true });
  await t.c.bosalt();
  assert.equal(t.kayitlar().length, 0);
  assert.match(t.c.sayfalar.at(-1), /kapanışa girmedi/);
});
