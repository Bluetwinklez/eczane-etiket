// Fatura paketi 19: belge ve stok eşleştirme kuralları.
// Barkod > tedarikçi ürün kodu > öğrenilmiş eşleşme kendiliğinden bağlar; ad + doz + ambalaj yalnız öneridir.
// Öğrenilen eşleşme şube kapsamlıdır, düzeltilir, silinir ve geri alınır. Tedarikçi şablonu değişince uyarı çıkar.
// Kritik fiyat ve KDV farkı onay kapısında yakalanır. Bütün veriler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f19-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const Barkod = require('../public/js/barkod');
const { urunOzellikleri, uyum, sablonImzasi } = require('../server/faturaEslesme');
const { birlesikKurallar } = require('../server/faturaKontrol');

const gtin = (govde) => govde + Barkod.ean13KontrolHanesi(govde);
const B_500_20 = gtin('869990019001');
const B_SADECE_BARKOD = gtin('869990019002');
let s;
let e;
let admin;
let sube2;
const urunler = {};

function urunEkle(ad, barkod = null, alis = 10) {
  return Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, ?)').run(ad, barkod, alis, alis * 1.5).lastInsertRowid);
}

test.before(async () => {
  s = await sunucuBaslat();
  e = await girisliIstemci(s.base, 'eczaci');
  admin = await girisliIstemci(s.base, 'admin');
  sube2 = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('Deneme Sube 19')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'admin'").run(sube2);
  urunler.d500_20 = urunEkle('Deneme Eslesme Ilac 500 mg 20 tablet', B_500_20, 10);
  urunler.d1000_20 = urunEkle('Deneme Eslesme Ilac 1000 mg 20 tablet', gtin('869990019003'), 18);
  urunler.d500_30 = urunEkle('Deneme Eslesme Ilac 500 mg 30 tablet', gtin('869990019004'), 14);
  urunler.kodlu = urunEkle('Deneme Kodlu Urun 250 mg 10 kapsul', null, 20);
  urunler.kodlu2 = urunEkle('Deneme Kodlu Urun 500 mg 10 kapsul', null, 30);
  urunler.diger = urunEkle('Deneme Baska Urun 100 ml surup', null, 40);
  urunler.yalniz = urunEkle('Deneme Barkodlu Urun 5 mg 28 tablet', B_SADECE_BARKOD, 25);
});
test.after(async () => {
  await s.kapat();
  fs.rmSync(process.env.ECZAM_FATURA_KLASORU, { recursive: true, force: true });
});

const satir = (urun_adi, ek = {}) => ({ urun_adi, miktar: 2, birim_fiyat: 10, kdv_orani: 10, kdv_tutari: 2, tutar: 20, ...ek });
let no = 0;
async function elleFatura(istemci, kalemler, ted = { tedarikci_ad: 'Deneme Eslesme Deposu', tedarikci_vkn: '1919191919' }) {
  const id = (await istemci.post('/api/faturalar/elle', {})).data.id;
  no += 1;
  const r = await istemci.put(`/api/faturalar/${id}`, { ...ted, fatura_no: `ESL-${no}`, tarih: '2026-12-10', kalemler });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return id;
}
const kalemleri = async (istemci, id) => (await istemci.get(`/api/faturalar/${id}`)).data.kalemler;
const kontrol = async (istemci, id) => (await istemci.get(`/api/faturalar/${id}/kontrol`)).data;
const katalogSatiri = async (istemci, id, sira) => (await kontrol(istemci, id)).maddeler.find((m) => m.kod === 'katalog').satirlar.find((x) => x.sira === sira);

test('ad çözümleme: doz, form ve ambalaj ayrılır; farklı doz/ambalaj uyumsuz sayılır, bilinmeyen eşit sayılmaz', () => {
  const a = urunOzellikleri('DENEME ESLESME ILAC 500MG 20 TB');
  assert.deepEqual([a.doz, a.form, a.ambalaj], [['500mg'], 'tablet', ['20']]);
  assert.deepEqual(urunOzellikleri('Deneme Şurup 250 mg/5 ml 150 ml').doz, ['250mg/5ml']);
  assert.deepEqual(urunOzellikleri('Deneme Şurup 250 mg/5 ml 150 ml').ambalaj, ['150ml']);
  assert.deepEqual(urunOzellikleri('Deneme Eff 1 g 10 tb').doz, ['1000mg']);
  const u = uyum(a, urunOzellikleri('Deneme Eslesme Ilac 1000 mg 30 film tablet'));
  assert.deepEqual([u.doz, u.form, u.ambalaj], ['farkli', 'ayni', 'farkli']);
  assert.equal(uyum(a, urunOzellikleri('Deneme Eslesme Ilac')).doz, 'bilinmiyor');
});

test('benzer adın farklı doz/ambalajı otomatik bağlanmaz ve tek tık önerisine girmez', async () => {
  const id = await elleFatura(e, [
    satir('DENEME ESLESME ILAC 1000MG 30 TB'),
    satir('DENEME ESLESME ILAC 500 MG 20 TABLET'),
    satir('DENEME ESLESME ILAC 750 MG 50 TB')
  ]);
  const ks = await kalemleri(e, id);
  assert.deepEqual(ks.map((k) => k.ilac_id), [null, null, null], 'ad benzerliği kendiliğinden bağlamaz');
  const ilk = await katalogSatiri(e, id, 1);
  assert.equal(ilk.durum, 'kontrol_gerekli');
  assert.ok(!ilk.oneriler.some((o) => [urunler.d500_20, urunler.d1000_20, urunler.d500_30].includes(o.id)), JSON.stringify(ilk.oneriler));
  const farkli = new Map(ilk.farkli_adaylar.map((x) => [x.id, x]));
  assert.equal(farkli.get(urunler.d1000_20).kural_kodu, 'ESL_FARKLI_AMBALAJ');
  assert.equal(farkli.get(urunler.d500_30).kural_kodu, 'ESL_FARKLI_DOZ');
  assert.match(farkli.get(urunler.d500_30).gerekce, /doz 1000mg ≠ 500mg/);
  // Ad, doz ve ambalaj aynı: ilk öneri olur ama yine kullanıcı seçer
  const ikinci = await katalogSatiri(e, id, 2);
  assert.equal(ikinci.oneriler[0].id, urunler.d500_20);
  assert.equal(ikinci.oneriler[0].kural_kodu, 'ESL_AD_DOZ_AMBALAJ');
  assert.equal(ikinci.kural_kodu, 'ESL_AD_DOZ_AMBALAJ');
  assert.equal((await katalogSatiri(e, id, 3)).oneriler.length, 0);
});

test('doğrulanmış barkod bağlar; 14 haneli GTIN başındaki sıfırla 13 haneli barkoda eşleşir', async () => {
  const id = await elleFatura(e, [satir('Herhangi Bir Ad', { barkod: B_500_20 }), satir('Baska Ad', { barkod: '0' + B_SADECE_BARKOD })]);
  const ks = await kalemleri(e, id);
  assert.deepEqual(ks.map((k) => [k.ilac_id, k.ilac_kaynak]), [[urunler.d500_20, 'barkod'], [urunler.yalniz, 'barkod']]);
});

test('tedarikçi ürün kodu öğrenilir; aynı kodla farklı doz gelirse bağlanmaz, kontrol gerekli olur', async () => {
  const ilk = await elleFatura(e, [satir('DNM KODLU URUN 250MG 10 KAP', { urun_kodu: 'dk-77' })]);
  assert.equal((await kalemleri(e, ilk))[0].urun_kodu, 'dk-77');
  assert.equal((await e.put(`/api/faturalar/${ilk}/kalem/1/ilac`, { ilac_id: urunler.kodlu })).status, 200);
  // Aynı kod, depo adı farklı yazmış: kodla bağlanır
  const ikinci = await elleFatura(e, [satir('KODLU URUN 250 MG 10 KAPSUL (YENI AMBALAJ ADI)', { urun_kodu: 'DK-77' })]);
  let k = (await kalemleri(e, ikinci))[0];
  assert.deepEqual([k.ilac_id, k.ilac_kaynak], [urunler.kodlu, 'hafiza']);
  // Aynı kod, satır 500 mg diyor: öğrenilen bağlantı uygulanmaz
  const ucuncu = await elleFatura(e, [satir('DNM KODLU URUN 500MG 10 KAP', { urun_kodu: 'DK-77' })]);
  k = (await kalemleri(e, ucuncu))[0];
  assert.equal(k.ilac_id, null);
  const ks = await katalogSatiri(e, ucuncu, 1);
  assert.equal(ks.kural_kodu, 'ESL_HAFIZA_CELISKI');
  assert.match(ks.gerekce, /doz 500mg ≠ 250mg/);
});

test('bir şubenin elle eşleştirmesi veya Unut işlemi diğer şubenin önerisini değiştirmez', async () => {
  const ad = 'DENEME SUBE AYRIMI 40 MG 7 TB';
  const s1 = await elleFatura(e, [satir(ad)]);
  assert.equal((await e.put(`/api/faturalar/${s1}/kalem/1/ilac`, { ilac_id: urunler.diger })).status, 200);
  // Şube 2'de aynı tedarikçi ve satır: şube 1'in öğrendiği bağlanmaz
  const s2 = await elleFatura(admin, [satir(ad)]);
  assert.equal((await kalemleri(admin, s2))[0].ilac_id, null);
  // Şube 2 başka ürüne bağlar ve sonra unutur
  assert.equal((await admin.put(`/api/faturalar/${s2}/kalem/1/ilac`, { ilac_id: urunler.kodlu2 })).status, 200);
  const s1b = await elleFatura(e, [satir(ad)]);
  let k = (await kalemleri(e, s1b))[0];
  assert.deepEqual([k.ilac_id, k.ilac_kaynak], [urunler.diger, 'hafiza'], 'şube 2 bağlaması şube 1 hafızasını değiştirmez');
  assert.equal((await admin.put(`/api/faturalar/${s2}/kalem/1/ilac`, { ilac_id: null })).status, 200);
  const s1c = await elleFatura(e, [satir(ad)]);
  k = (await kalemleri(e, s1c))[0];
  assert.deepEqual([k.ilac_id, k.ilac_kaynak], [urunler.diger, 'hafiza'], 'şube 2 Unut işlemi şube 1 hafızasını silmez');
  // Şube 1 unutursa şube 1'de bağlanmaz
  assert.equal((await e.put(`/api/faturalar/${s1c}/kalem/1/ilac`, { ilac_id: null })).status, 200);
  assert.equal((await kalemleri(e, await elleFatura(e, [satir(ad)])))[0].ilac_id, null);
  // Geçmiş şube kapsamlıdır
  const g1 = (await e.get('/api/faturalar/eslesme-hafizasi/gecmis')).data;
  const g2 = (await admin.get('/api/faturalar/eslesme-hafizasi/gecmis')).data;
  assert.ok(g1.every((g) => g.sube_id !== sube2) && g1.some((g) => g.islem === 'unut'));
  assert.ok(g2.length >= 2 && g2.every((g) => g.sube_id === sube2));
});

test('hafıza yönetimi: listele, düzelt, sil, geri al; başka şubenin kaydına erişilemez', async () => {
  const ad = 'DENEME YONETIM URUNU 10 MG 30 TB';
  const f = await elleFatura(e, [satir(ad)]);
  assert.equal((await e.put(`/api/faturalar/${f}/kalem/1/ilac`, { ilac_id: urunler.diger, gerekce: 'ilk bağlama' })).status, 200);
  const liste = (await e.get('/api/faturalar/eslesme-hafizasi?q=yonetim')).data;
  const kayit = liste.kayitlar.find((x) => x.ornek_ad === ad);
  assert.ok(kayit, JSON.stringify(liste));
  assert.deepEqual([kayit.ilac_id, kayit.anahtar.tur], [urunler.diger, 'ad']);
  // Başka şube göremez, düzeltemez, silemez
  assert.ok(!(await admin.get('/api/faturalar/eslesme-hafizasi?q=yonetim')).data.kayitlar.some((x) => x.id === kayit.id));
  assert.equal((await admin.put(`/api/faturalar/eslesme-hafizasi/${kayit.id}`, { ilac_id: urunler.kodlu })).status, 404);
  assert.equal((await admin.del(`/api/faturalar/eslesme-hafizasi/${kayit.id}`)).status, 404);
  // Kasiyer giremez
  const kas = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await kas.get('/api/faturalar/eslesme-hafizasi')).status, 403);
  // Düzelt: sonraki fatura yeni ürüne bağlanır
  assert.equal((await e.put(`/api/faturalar/eslesme-hafizasi/${kayit.id}`, { ilac_id: urunler.kodlu, gerekce: 'yanlış öğrenilmiş' })).status, 200);
  assert.equal((await kalemleri(e, await elleFatura(e, [satir(ad)])))[0].ilac_id, urunler.kodlu);
  // Geçmiş: öğren + düzelt, düzeltmeyi geri al -> eski ürün
  let gecmis = (await e.get(`/api/faturalar/eslesme-hafizasi/gecmis?hafiza_id=${kayit.id}`)).data;
  assert.deepEqual(gecmis.map((g) => g.islem), ['duzelt', 'ogren']);
  assert.equal(gecmis[0].gerekce, 'yanlış öğrenilmiş');
  assert.equal((await admin.post(`/api/faturalar/eslesme-hafizasi/gecmis/${gecmis[0].id}/geri-al`, {})).status, 404);
  assert.equal((await e.post(`/api/faturalar/eslesme-hafizasi/gecmis/${gecmis[0].id}/geri-al`, {})).status, 200);
  assert.equal((await e.post(`/api/faturalar/eslesme-hafizasi/gecmis/${gecmis[0].id}/geri-al`, {})).status, 409, 'iki kez geri alınmaz');
  assert.equal((await kalemleri(e, await elleFatura(e, [satir(ad)])))[0].ilac_id, urunler.diger);
  // Sil (unut) ve geri al
  const sil = await e.del(`/api/faturalar/eslesme-hafizasi/${kayit.id}`);
  assert.equal(sil.status, 200);
  assert.equal((await kalemleri(e, await elleFatura(e, [satir(ad)])))[0].ilac_id, null);
  assert.equal((await e.post(`/api/faturalar/eslesme-hafizasi/gecmis/${sil.data.gecmis_id}/geri-al`, {})).status, 200);
  assert.equal((await kalemleri(e, await elleFatura(e, [satir(ad)])))[0].ilac_id, urunler.diger);
  gecmis = (await e.get('/api/faturalar/eslesme-hafizasi/gecmis')).data;
  assert.ok(gecmis.some((g) => g.islem === 'geri_al' && g.kaynak_gecmis_id === sil.data.gecmis_id));
  // Geçmiş değiştirilemez
  assert.throws(() => db.prepare("UPDATE fatura_eslesme_gecmisi SET islem = 'ogren' WHERE id = ?").run(sil.data.gecmis_id), /değiştirilemez/);
});

test('aidiyeti belirsiz eski eşleşme kendiliğinden bağlanmaz, öneri olur', async () => {
  const ad = 'DENEME ESKI HAFIZA 20 MG 14 TB';
  db.prepare('INSERT INTO fatura_urun_hafizasi (sube_id, tedarikci_anahtar, urun_anahtar, ilac_id) VALUES (NULL, ?, ?, ?)')
    .run('v:1919191919', 'a:' + ad.toLocaleLowerCase('tr-TR'), urunler.diger);
  const id = await elleFatura(e, [satir(ad)]);
  assert.equal((await kalemleri(e, id))[0].ilac_id, null);
  const ks = await katalogSatiri(e, id, 1);
  assert.equal(ks.kural_kodu, 'ESL_HAFIZA_BELIRSIZ');
  assert.equal(ks.oneriler[0].id, urunler.diger);
  assert.ok((await e.get('/api/faturalar/eslesme-hafizasi')).data.aidiyeti_belirsiz >= 1);
});

test('kritik fiyat ve KDV farkı onay kapısında kural kodu ve gerekçeyle yakalanır', async () => {
  // Katalogda alış 25 TL; faturada net 40 TL (+%60): kritik fiyat. 2. satırda KDV tutarı yanlış.
  const id = await elleFatura(e, [
    satir('Deneme barkodlu', { barkod: B_SADECE_BARKOD, miktar: 1, birim_fiyat: 40, kdv_orani: 0, kdv_tutari: 0, tutar: 40 }),
    satir('Deneme KDV hatali', { miktar: 1, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 25, tutar: 100 })
  ]);
  const k = await kontrol(e, id);
  const fiyat = k.maddeler.find((m) => m.kod === 'fiyat');
  assert.equal(fiyat.seviye, 'kritik');
  assert.equal(fiyat.kurallar[0].kod, 'FIYAT_KRITIK');
  const kdv = k.maddeler.find((m) => m.kod === 'kdv');
  assert.deepEqual([kdv.seviye, kdv.kurallar[0].kod, kdv.kurallar[0].satir], ['kritik', 'KDV_TUTAR', 2]);
  const kodlar = k.kurallar.map((x) => x.kod);
  assert.ok(kodlar.includes('FIYAT_KRITIK') && kodlar.includes('KDV_TUTAR'), JSON.stringify(kodlar));
  assert.ok(k.kurallar.some((x) => x.grup === 'eslesme' && x.satir === 2), 'bağlanmamış satır eşleşme kuralı olarak döner');
  assert.equal(k.kurallar[0].seviye, 'kritik', 'kritik kurallar önce gelir');
  assert.ok(k.kurallar.every((x) => x.kod && x.grup && x.seviye && x.gerekce));
  // İşaretsiz onay reddedilir
  const red = await e.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: ['toplam', 'katalog'] });
  assert.equal(red.status, 409);
  assert.ok(red.data.eksik.includes('fiyat') && red.data.eksik.includes('kdv'), JSON.stringify(red.data.eksik));
  const sorunlu = k.maddeler.filter((m) => m.sorun).map((m) => m.kod);
  assert.equal((await e.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: sorunlu })).status, 200);
});

test('öğrenilmiş eşleşmeyle bağlı satırda belirgin fiyat farkı eşleşme şüphesi olarak kritik işaretlenir', async () => {
  const ad = 'DENEME FIYAT SUPHESI 5 MG 28 TB';
  const f = await elleFatura(e, [satir(ad, { miktar: 1, birim_fiyat: 25, kdv_orani: 0, kdv_tutari: 0, tutar: 25 })]);
  assert.equal((await e.put(`/api/faturalar/${f}/kalem/1/ilac`, { ilac_id: urunler.yalniz })).status, 200);
  const id = await elleFatura(e, [satir(ad, { miktar: 1, birim_fiyat: 28.5, kdv_orani: 0, kdv_tutari: 0, tutar: 28.5 })]);
  assert.equal((await kalemleri(e, id))[0].ilac_kaynak, 'hafiza');
  const fiyat = (await kontrol(e, id)).maddeler.find((m) => m.kod === 'fiyat');
  assert.deepEqual([fiyat.sorun, fiyat.kurallar[0].kod, fiyat.seviye], [true, 'ESL_FIYAT_SUPHELI', 'kritik']);
});

const BASLIK_A = 'Sıra  Ürün Adı  Barkod  Miktar  Birim  Birim Fiyat  İsk%  KDV%  KDV Tutarı  Tutar';
const BASLIK_B = 'Barkod  Ürün Adı  Miktar  MF  Birim Fiyat  KDV%  Tutar';
function ocrMetni(baslik, faturaNo) {
  return [
    'DENEME SABLON DEPOSU A.S.',
    'VKN: 1818181818',
    `Fatura No: ${faturaNo}`,
    'Fatura Tarihi: 10.12.2026',
    baslik,
    `1 DENEME SABLON URUN 10 MG 20 TABLET ${gtin('869990019010')} 2 KUTU 50,00 %0 %10 10,00 100,00`,
    'Mal Hizmet Toplam Tutarı: 100,00 TL',
    'Hesaplanan KDV: 10,00 TL',
    'Ödenecek Tutar: 110,00 TL'
  ].join('\n');
}
async function ocrFatura(baslik, faturaNo) {
  const id = (await e.post('/api/faturalar/elle', {})).data.id;
  const r = await e.post(`/api/faturalar/${id}/yerel-oku`, { metin: ocrMetni(baslik, faturaNo) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return id;
}
async function onayla(id, haric = []) {
  const k = await kontrol(e, id);
  return e.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: k.maddeler.filter((m) => m.sorun && !haric.includes(m.kod)).map((m) => m.kod) });
}

test('tedarikçi şablonu: onaylanan dizilim sürüm olur; eski şablon yeni dizilimde uyarır, körü körüne uygulanmaz', async () => {
  assert.equal(sablonImzasi(ocrMetni(BASLIK_A, 'X')).imza, 'ad|barkod|miktar|fiyat|iskonto|kdv|tutar#no:ust#toplam:alt');
  assert.equal(sablonImzasi('düz metin, tablo başlığı yok'), null);
  const ilk = await ocrFatura(BASLIK_A, 'SBL2026000000001');
  assert.ok(!(await kontrol(e, ilk)).maddeler.some((m) => m.kod === 'sablon'), 'şablon yokken uyarı yok');
  assert.equal((await onayla(ilk)).status, 200);
  let sablonlar = (await e.get('/api/faturalar/sablonlar')).data;
  assert.deepEqual(sablonlar.map((x) => [x.surum, x.durum]), [[1, 'aktif']]);
  assert.deepEqual(sablonlar[0].sutunlar.sutunlar, ['ad', 'barkod', 'miktar', 'fiyat', 'iskonto', 'kdv', 'tutar']);
  // Aynı dizilim: uyarı yok
  assert.ok(!(await kontrol(e, await ocrFatura(BASLIK_A, 'SBL2026000000002'))).maddeler.some((m) => m.kod === 'sablon'));
  // Yeni dizilim: uyarı, işaretlenmeden onay yok
  const yeni = await ocrFatura(BASLIK_B, 'SBL2026000000003');
  const k = await kontrol(e, yeni);
  const madde = k.maddeler.find((m) => m.kod === 'sablon');
  assert.ok(madde && madde.sorun, JSON.stringify(k.maddeler.map((m) => m.kod)));
  assert.equal(madde.kurallar[0].kod, 'SABLON_DEGISTI');
  assert.match(madde.detay[0], /şablon sürüm 1/);
  assert.match(madde.detay.at(-1), /Eski sütun eşlemesi bu belgeye uygulanmadı/);
  assert.ok(k.kurallar.some((x) => x.kod === 'SABLON_DEGISTI' && x.grup === 'belge'));
  const red = await onayla(yeni, ['sablon']);
  assert.equal(red.status, 409);
  assert.deepEqual(red.data.eksik, ['sablon']);
  assert.equal((await onayla(yeni)).status, 200);
  sablonlar = (await e.get('/api/faturalar/sablonlar')).data;
  assert.deepEqual(sablonlar.map((x) => [x.surum, x.durum]), [[2, 'aktif'], [1, 'eski']]);
  // Başka şube bu şablonu görmez, kaldıramaz
  assert.equal((await admin.get('/api/faturalar/sablonlar')).data.length, 0);
  assert.equal((await admin.del(`/api/faturalar/sablonlar/${sablonlar[0].id}`)).status, 404);
  assert.equal((await e.del(`/api/faturalar/sablonlar/${sablonlar[0].id}`)).status, 200);
  assert.ok(!(await kontrol(e, await ocrFatura(BASLIK_A, 'SBL2026000000004'))).maddeler.some((m) => m.kod === 'sablon'), 'kaldırılan şablon karşılaştırılmaz');
});

test('birleşik kurallar: teslim eksiği, MF eksiği ve olası tekrar kural koduyla, onayı engellemeden döner', () => {
  const kalemler = [{ id: 1, sira: 1, urun_adi: 'Deneme', miktar: 10, mf: 1 }, { id: 2, sira: 2, urun_adi: 'Deneme 2', miktar: 5, mf: 0 }];
  const teslimler = new Map([[1, { teslim: { adet: 10, mf: 0 } }], [2, { teslim: { adet: 6, mf: 0 } }]]);
  const k = birlesikKurallar([{ kod: 'kdv', grup: 'finans', sorun: true, kurallar: [{ kod: 'KDV_TUTAR', seviye: 'kritik', gerekce: 'x', satir: 1 }] }],
    { kalemler, teslimler, olasiAdaylar: [{ id: 7, fatura_no: 'D-1' }] });
  assert.deepEqual(k.map((x) => [x.kod, x.grup, x.onay_gerekli]), [
    ['KDV_TUTAR', 'finans', true], ['KIMLIK_OLASI_TEKRAR', 'kimlik', false], ['TESLIM_MF_EKSIK', 'teslim', false], ['TESLIM_FAZLA', 'teslim', false]
  ]);
  assert.match(k[2].gerekce, /beklenen 1, teslim alınan 0 \(1 eksik\)/);
  // Hiç teslim yoksa teslim kuralı üretilmez (henüz stoğa alınmamış fatura)
  assert.equal(birlesikKurallar([], { kalemler, teslimler: new Map([[1, { teslim: { adet: 0, mf: 0 } }]]) }).length, 0);
});

test('Paket 19: SEMA_SURUMU 8 veritabanında eski hafıza korunur; tek şubede şubeye, çok şubede belirsize aktarılır', () => {
  const { execFileSync } = require('node:child_process');
  const { DatabaseSync } = require('node:sqlite');
  const { TABLO_SIRASI } = require('../server/yedek');
  for (const t of ['fatura_urun_hafizasi', 'fatura_eslesme_gecmisi', 'fatura_tedarikci_sablonlari']) assert.ok(TABLO_SIRASI.includes(t), t);
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-f19-sema-'));
  const dbYolu = path.join(dizin, 'eczane.db');
  const ac = () => JSON.parse(execFileSync(process.execPath, [
    '--no-warnings=ExperimentalWarning', '-e',
    "const { baseDb, SEMA_SURUMU } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, hedef: SEMA_SURUMU })); baseDb.close();"
  ], { cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' }).trim().split('\n').pop());
  const eskiyeDondur = () => {
    const vt = new DatabaseSync(dbYolu);
    try {
      const ilac = vt.prepare('SELECT id FROM ilaclar ORDER BY id LIMIT 1').get().id;
      vt.exec(`DROP TABLE fatura_eslesme_gecmisi; DROP TABLE fatura_tedarikci_sablonlari; DROP TABLE fatura_urun_hafizasi;
        DROP INDEX IF EXISTS idx_fatura_kalemleri_urun_kodu;
        ALTER TABLE fatura_kalemleri DROP COLUMN urun_kodu; ALTER TABLE faturalar DROP COLUMN sablon_imzasi;
        CREATE TABLE fatura_urun_hafizasi (tedarikci_anahtar TEXT NOT NULL, urun_anahtar TEXT NOT NULL,
          ilac_id INTEGER NOT NULL REFERENCES ilaclar(id) ON DELETE CASCADE, kullanim INTEGER NOT NULL DEFAULT 1,
          guncelleme TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (tedarikci_anahtar, urun_anahtar));
        PRAGMA user_version = 8;`);
      vt.prepare("INSERT INTO fatura_urun_hafizasi (tedarikci_anahtar, urun_anahtar, ilac_id, kullanim) VALUES ('v:1111111111', 'a:deneme eski', ?, 4)").run(ilac);
    } finally {
      vt.close();
    }
  };
  const oku = () => {
    const vt = new DatabaseSync(dbYolu);
    try {
      const sutunlar = (t) => vt.prepare(`PRAGMA table_info(${t})`).all().map((r) => r.name);
      assert.ok(sutunlar('fatura_kalemleri').includes('urun_kodu'));
      assert.ok(sutunlar('faturalar').includes('sablon_imzasi'));
      for (const s of ['sube_id', 'ornek_ad', 'kullanici_id', 'olusturma']) assert.ok(sutunlar('fatura_urun_hafizasi').includes(s), s);
      assert.ok(vt.prepare("SELECT name FROM sqlite_master WHERE name = 'trg_fatura_eslesme_gecmisi_degismez'").get());
      assert.ok(vt.prepare("SELECT name FROM sqlite_master WHERE name = 'uq_fatura_tedarikci_sablonu_aktif'").get());
      return vt.prepare("SELECT sube_id, kullanim FROM fatura_urun_hafizasi WHERE urun_anahtar = 'a:deneme eski'").get();
    } finally {
      vt.close();
    }
  };
  try {
    const ilk = ac();
    assert.equal(ilk.v, ilk.hedef);
    assert.ok(ilk.hedef >= 9);
    // Örnek veride iki şube var: eski satırın şubesi belirsizdir
    eskiyeDondur();
    assert.equal(ac().v, ilk.hedef);
    assert.deepEqual({ ...oku() }, { sube_id: null, kullanim: 4 });
    // Tek şubeli kurulum: eski satır o şubeye aktarılır
    const vt = new DatabaseSync(dbYolu);
    let ilkSube;
    try {
      ilkSube = vt.prepare('SELECT MIN(id) AS id FROM subeler').get().id;
      vt.exec(`PRAGMA foreign_keys = OFF; UPDATE kullanicilar SET sube_id = ${ilkSube}; DELETE FROM subeler WHERE id <> ${ilkSube};`);
    } finally {
      vt.close();
    }
    eskiyeDondur();
    assert.equal(ac().v, ilk.hedef);
    assert.deepEqual({ ...oku() }, { sube_id: ilkSube, kullanim: 4 });
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});
