// En büyük gider, iki dönemin kıyası, not ve rica cümleleri, nezaket sözleri, kayıtlı ürün adının gizlenmemesi ve gece yarısını aşan kartlar.
// Tarih 26 Aralık 2026'ya (cumartesi) sabittir; Türkiye saatinde gün 21:00Z'de değişir.
const { test, before, after, beforeEach, mock } = require('node:test');
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T09:00:00Z') });
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { sinavKur, ekle } = require('./asistanSinavi');
const app = require('../server/app');
const { db } = require('../server/db');
const izinler = require('../server/asistan/izinler');
const { kimlikHaritasi } = require('../server/asistan/kimlikHaritasi');
const { saatFarki } = require('../server/zaman');

const ORTAM = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'ECZAM_AI_ANAHTAR_DOSYASI'];
const onceki = ORTAM.map((ad) => [ad, process.env[ad]]);
let sunucu, x, c, giden, davranis;
let acik = [];

before(async () => {
  for (const ad of ORTAM) delete process.env[ad];
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'deneme-anahtari', ECZAM_AI_ANAHTAR_DOSYASI: join(tmpdir(), `eczam-kucuk-bos-${process.pid}`) });
  app.locals.asistanIstemcisi = { beta: { messages: { toolRunner: async (params) => {
    giden.push(JSON.stringify(params.messages));
    await davranis?.(async (ad, girdi) => JSON.parse(await params.tools.find((y) => y.name === ad).run(girdi)));
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Genel bilgi yanıtı.' }] };
  } } } };
  sunucu = await sunucuBaslat();
});
after(async () => {
  delete app.locals.asistanIstemcisi;
  for (const [ad, deger] of onceki) { if (deger === undefined) delete process.env[ad]; else process.env[ad] = deger; }
  await sunucu.kapat();
});
beforeEach(() => { giden = []; davranis = null; });

const GIDERLER = [['2026-12-05', 'kira', 'Dükkân kirası', 12000], ['2026-12-20', 'diger', 'Kargo', 300], ['2026-12-22', 'diger', 'Tabela', 13000],
  ['2026-11-05', 'kira', 'Dükkân kirası', 11000], ['2026-11-10', 'diger', 'Kargo', 500], ['2026-11-28', 'fatura', 'Elektrik', 900], ['2026-10-05', 'kira', 'Dükkân kirası', 10000]];
// saat: kartın açıldığı an. Verilmezse her sınama bir dakikadan fazla ileridedir (onay rotası sınırı).
async function kur({ saat, gider = GIDERLER } = {}) {
  if (saat) mock.timers.setTime(Date.parse(saat)); else mock.timers.tick(61_000);
  for (const [istemci, kimlik] of acik) { app.locals.apiSinirlayici.sifirla(); await istemci.onay('/api/asistan/vazgec', { onayKimligi: kimlik }); }
  acik = [];
  app.locals.apiSinirlayici.sifirla();
  x = sinavKur({ ikiSube: false });
  x.u.calpol = ekle('ilaclar', { ad: 'Calpol 120 mg', kritik_stok: 1, satis_fiyati: 80, alis_fiyati: 50, barkod: '8690000000777' });
  db.exec('DELETE FROM giderler');
  for (const [tarih, kategori, aciklama, tutar] of gider) ekle('giderler', { sube_id: 1, kategori, aciklama, tutar, tarih });
  c = {};
  for (const [k, rol] of [['K', 'kasiyer'], ['E', 'eczaci'], ['A', 'admin']]) c[k] = await girisliIstemci(sunucu.base, rol);
  const admin = db.prepare("SELECT * FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  izinler.izinleriYaz(1, izinler.izinleriOku(1).surum, { admin: [], eczaci: [], kasiyer: [] });
  izinler.serbestSohbetYaz(1, true, admin);
  izinler.kucukDuzeltmeYaz(1, false, admin);
}
async function sor(rol, cumle) {
  const mesajlar = [];
  let veri;
  for (const metin of cumle.split('>>')) {
    app.locals.apiSinirlayici.sifirla();
    mesajlar.push({ rol: 'kullanici', metin: metin.trim(), serbest: true });
    const r = await c[rol].post('/api/asistan', { pencere: true, mesajlar });
    assert.equal(r.status, 200, `${cumle}: ${JSON.stringify(r.data)}`);
    veri = r.data;
    acik.push(...(veri.onaylar ?? []).map((o) => [c[rol], o.onayKimligi]));
    mesajlar.push({ rol: 'asistan', metin: veri.yanit || '-', serbest: true });
  }
  return veri;
}
const onayla = (rol, veri) => c[rol].onay('/api/asistan/onayla', { onayKimligi: veri.onaylar.length > 1 ? veri.grupKimligi : veri.onaylar[0].onayKimligi });
const TABLOLAR = ['ilaclar', 'ilac_stok', 'stok_hareketleri', 'tedarikci_hareketleri', 'cari_hareketler', 'giderler', 'gorevler', 'satislar', 'kasa_hareketleri', 'kasa_kapanislari', 'siparisler', 'asistan_islemleri', 'vardiya_notlari'];
const iz = () => JSON.stringify(TABLOLAR.map((t) => db.prepare(`SELECT * FROM ${t}`).all()));
const metni = (veri) => JSON.stringify(veri).replace(/\\n/g, ' ');
const deger = (veri, alan) => veri.onaylar?.[0].fark.find((f) => f.alan === alan)?.sonra;
const hepsi = (baslik, satirlar, isle) => test(baslik, async (t) => {
  for (const satir of satirlar) await t.test([satir].flat()[0], async () => { await kur(); await isle(satir); });
});
async function oku(rol, cumle, desenler, degil) {
  const once = iz();
  const r = await sor(rol, cumle);
  const m = metni(r);
  assert.equal(r.onaylar, undefined, m);
  for (const d of [desenler].flat()) assert.match(m, d, cumle);
  if (degil) assert.doesNotMatch(m, degil, cumle);
  assert.equal(iz(), once);
  assert.equal(giden.length, 0, `dışarı istek gitti: ${cumle}`);
}
async function kartsiz(rol, cumle, desen) {
  const once = iz();
  const r = await sor(rol, cumle);
  assert.equal(r.onaylar, undefined, metni(r));
  assert.equal(r.tamamlananlar, undefined, metni(r));
  assert.equal(iz(), once);
  if (desen) assert.match(metni(r), desen);
}

// ---- 1. En büyük gider ----
const ARALIK = [/En büyük kayıt: Tabela, 13\.000,00 TL \(22\.12\.2026\)/, /En çok harcanan tür: Diğer, 13\.300,00 TL \(2 kayıt\)/, /Dönemin toplamı: 25\.300,00 TL, 3 kayıt/];
hepsi('en büyük gider: kayıt ve tür söylenir', [['en büyük giderimiz ne', ARALIK], ['bu ay en çok neye harcadık', ARALIK], ['bu ayın en yüksek gideri hangisi', ARALIK], ['paramız en çok nereye gidiyor', ARALIK],
  ['geçen ay en büyük gider', [/Dükkân kirası, 11\.000,00 TL/, /tür: Kira, 11\.000,00 TL/]], ['en büyük giderimiz ne >> geçen ay', [/Dükkân kirası, 11\.000,00 TL/]],
  ['geçen ay en büyük kargo gideri', [/Kargo, 500,00 TL \(10\.11\.2026\)/]], ['en az neye harcadık', [/En küçük kayıt: Kargo, 300,00 TL/, /En az harcanan tür: Kira, 12\.000,00 TL/]]], ([cumle, desen]) => oku('A', cumle, desen));
test('kayıt yoksa en büyük gider uydurulmaz', async () => { await kur({ gider: [] }); await oku('A', 'en büyük giderimiz ne', /Kayıt yok/, /En büyük kayıt/); });
hepsi('gider sorularında yetki değişmez', ['en büyük giderimiz ne', 'bu ay en çok neye harcadık', 'gider geçen aya göre arttı mı'], (cumle) => oku('K', cumle, /yetkiniz yok/, /\d,\d\d TL/));

// ---- 2. İki dönemin kıyası ----
hepsi('ay bitmeden eski ayın aynı gününe kadar olan bölümüyle karşılaştırılır', ['gider geçen aya göre arttı mı', 'giderler arttı mı', 'bu ay geçen aydan daha mı çok harcadık', 'masraflar geçen aya göre azaldı mı'],
  (cumle) => oku('A', cumle, [/Gider arttı\. Fark: 13\.800,00 TL \(%120\)/, /Aralık 2026 \(01\.12\.2026 – 26\.12\.2026\): 25\.300,00 TL, 3 kayıt/, /Kasım 2026 \(01\.11\.2026 – 26\.11\.2026\): 11\.500,00 TL, 2 kayıt/, /Aralık 2026 henüz bitmedi/, /Kasım 2026 döneminin tamamı: 12\.400,00 TL/]));
hepsi('biten aylar tam karşılaştırılır', ['kasım gideri ekime göre arttı mı', 'geçen ay gider önceki aya göre arttı mı'],
  (cumle) => oku('A', cumle, [/Gider arttı\. Fark: 2\.400,00 TL \(%24\)/, /30\.11\.2026\): 12\.400,00 TL/, /31\.10\.2026\): 10\.000,00 TL/], /henüz bitmedi/));
hepsi('tür, geçen yıl ve azalış', [['kargo gideri geçen aya göre arttı mı', [/Gider azaldı\. Fark: 200,00 TL \(%40\)/]], ['bu ay gider geçen yıla göre arttı mı', [/Aralık 2025 döneminde kayıt olmadığı için arttı ya da azaldı diyemem/]],
  ['geçen aydan bu yana masraf arttı mı', [/anlayamadım/]]], ([cumle, desen]) => oku('A', cumle, desen));

// ---- 3. Rica biçiminde not ve görev ----
hepsi('not yalnız yazılan metindir', [['not ekler misin: dolabı kontrol et', 'dolabı kontrol et'], ['not ekleyebilir misin: dolabı kontrol et', 'dolabı kontrol et'], ['not ekler misiniz: dolabı kontrol et', 'dolabı kontrol et'],
  ['bana bir not ekler misin: yarın kargo gelecek', 'yarın kargo gelecek'], ['not eklemez misin: dolabı kontrol et', 'dolabı kontrol et'], ['Not Ekler Misin: İnci hanım arayacak', 'İnci hanım arayacak'],
  ['vardiya notu yazar mısın: kasa anahtarı çekmecede', 'kasa anahtarı çekmecede'], ['not ekler misin yarın kargo gelecek', 'yarın kargo gelecek'], ['dolabı kontrol et diye not ekler misin', 'dolabı kontrol et'],
  ['"misin markası soruldu" diye not ekle', 'misin markası soruldu']], async ([cumle, metin]) => {
  const r = await sor('A', cumle);
  assert.equal(r.onaylar?.length, 1, metni(r));
  assert.equal(deger(r, 'Not'), metin);
  assert.equal((await onayla('A', r)).status, 200);
  assert.equal(db.prepare('SELECT metin FROM vardiya_notlari ORDER BY id DESC').get().metin, metin);
});
hepsi('görev başlığına da rica sözü karışmaz', ['görev ekler misin: rafları düzenle', 'rafları düzenle diye görev ekler misin'], async (cumle) => { const r = await sor('A', cumle); assert.equal(deger(r, 'Başlık'), 'Rafları düzenle', metni(r)); });
test('metni olmayan not ricası kart açmaz', async () => { await kur(); await kartsiz('A', 'not ekler misin'); });

// ---- 4 ve 5. Olumsuz sorulu rica, nezaket sözü ----
const FIYAT = ['Satış fiyatı', '90,00 TL'];
const GIDER = ['Tutar', '200,00 TL'];
const kart = async ([cumle, [alan, sonra]]) => {
  const once = iz();
  const r = await sor('A', cumle);
  assert.equal(r.onaylar?.length, 1, metni(r));
  assert.equal(deger(r, alan), sonra);
  assert.equal(iz(), once, 'onaydan önce kayıt değişti');
};
hepsi('"yapmaz mısın" ricadır, onay kartı açar', [['calpolün fiyatını 90 yapmaz mısın', FIYAT], ['calpolün fiyatını 90 yapmaz mısınız', FIYAT], ['200 lira kargo gideri eklemez misin', GIDER], ['200 lira kargo gideri kaydetmez misin', GIDER], ['200 lira kargo gideri ekleyemez misin', GIDER]], kart);
hepsi('gerçek ret ve soru kart açmaz', ['calpolün fiyatını 90 yapma', 'calpolün fiyatını 90 yapmayalım', 'calpolün fiyatını 90 yapmıyor musun', 'calpolün fiyatını 90 yapmadın mı', 'calpolün fiyatını 90 yapmayacak mısın', 'calpolün fiyatını 90 yapmaz',
  'calpolün fiyatını 90 yapmaz mıyız', 'calpolün fiyatını 90 yapar mısın yapmaz mısın', '200 lira kargo gideri ekleme', '200 lira kargo gideri eklemiyor musun'], (cumle) => kartsiz('A', cumle));
hepsi('nezaket sözü koşul değildir', [['işin yoksa calpolün fiyatını 90 yap', FIYAT], ['işiniz yoksa calpolün fiyatını 90 yapar mısınız', FIYAT], ['başka işin yoksa 200 lira kargo gideri ekle', GIDER], ['acil işin yoksa calpolün fiyatını 90 yapmaz mısın', FIYAT],
  ['zahmet olmazsa calpolün fiyatını 90 yap', FIYAT], ['mümkünse 200 lira kargo gideri ekle', GIDER]], kart);
hepsi('gerçek koşul kart açmaz', ['stok yoksa calpolün fiyatını 90 yap', 'kargo gelirse calpolün fiyatını 90 yap', 'eczacı onaylarsa calpolün fiyatını 90 yap', 'işin yoksa stok yoksa calpolün fiyatını 90 yap', 'müşterinin işi yoksa calpolün fiyatını 90 yap', 'işin bitince calpolün fiyatını 90 yap',
  'stok yoksa calpolün fiyatını 90 yapmaz mısın'], (cumle) => kartsiz('A', cumle, /koşul/));
test('rica yetkiyi genişletmez', async () => { await kur(); for (const s of ['calpolün fiyatını 90 yapmaz mısın', 'işin yoksa calpolün fiyatını 90 yap']) await kartsiz('K', s, /yetkiniz yok/); });

// ---- 6. Kayıtlı ürünün adı ----
const maskele = (s) => kimlikHaritasi().maskele(s);
const URUN_SORULARI = ['altın otu çayı ne işe yarar', 'kara mürver ne işe yarar', 'Altın Otu Çayının fiyatı', 'bizde kara mürver şurubu var mı', 'kara mürverin faydası nedir'];
async function kisiler() {
  await kur();
  for (const ad of ['Ayşe Altın', 'Mehmet Kara', 'Murat Otu', 'Fatma Çay', 'Ali Demir']) ekle('musteriler', { ad_soyad: ad });
}
const urunler = () => { for (const ad of ['Altın Otu Çayı 40 gr', 'Kara Mürver Şurubu 150 ml']) ekle('ilaclar', { ad, kritik_stok: 1, satis_fiyati: 50, alis_fiyati: 30 }); };
test('kayıtlı ürünün adı açık kalır; ürün kayıtlı değilse gizlenir', async () => {
  await kisiler();
  for (const s of URUN_SORULARI) assert.match(maskele(s), /\[KİŞİ-\d+\]/, s);
  urunler();
  for (const s of URUN_SORULARI) assert.equal(maskele(s), s);
});
test('ürün kayıtlı olsa da kişiyi anlatabilecek cümlede ad gizlenir', async () => {
  await kisiler();
  urunler();
  for (const s of ['kara mürver kullanıyor', 'altın otu almış', 'kara mürvere borcu var', 'kara geldi mi', 'mehmet kara mürver istedi', 'altın aldı', 'kara mürver hanımın telefonu', 'bizim kara mürver sever', "kara'nın mürveri", 'demir kara mürver', 'Mehmet Kara mürver', 'mürver kara', 'altın çilek nedir']) {
    const m = maskele(s);
    assert.match(m, /\[KİŞİ-\d+\]/, s);
    assert.doesNotMatch(m, /(?<![a-zçğıöşü])(?:mehmet|ayşe) /i, `${s} → ${m}`);
  }
});
test('hizmete giden soruda kayıtlı ürün açık, kişi gizlidir', async () => {
  await kisiler();
  urunler();
  await sor('A', 'kara mürver çocuklara verilir mi');
  await sor('A', 'Mehmet Kara nasıl biri');
  const hepsiGiden = giden.join('\n');
  assert.match(hepsiGiden, /kara mürver çocuklara/);
  assert.doesNotMatch(hepsiGiden, /Mehmet/);
});
test('yalnız kişi adlarından oluşan ürün adı kanıt değildir', async () => {
  await kisiler();
  ekle('ilaclar', { ad: 'Kara Altın Demir takviye', kritik_stok: 1, satis_fiyati: 50, alis_fiyati: 30 });
  assert.doesNotMatch(maskele('kara altın ne yapar'), /kara altın/);
});

// ---- 7. Gece yarısını aşan kart ----
// Yerel saat: sınama hangi saat farkıyla çalışırsa çalışsın gece yarısı aynı yerdedir.
const yerelAn = (an) => new Date(Date.parse(an + 'Z') - saatFarki() * 3_600_000).toISOString();
const GECE = yerelAn('2026-12-26T23:59:00');
const SONRA = Date.parse(yerelAn('2026-12-27T00:01:00'));
const PARA = ['selçuğa 100 lira nakit ödeme yaptık', 'mehmet demir 75 lira ödedi', 'kasayı 500 lira ile kapat'];
test('gece yarısından sonra onaylanan para kartı uygulanmaz, yeni kart bugüne yazar', async (t) => {
  for (const cumle of PARA) await t.test(cumle, async () => {
    await kur({ saat: GECE });
    const r = await sor('A', cumle);
    assert.equal(deger(r, 'Tarih'), 'bugün (26.12.2026)');
    const once = iz();
    mock.timers.setTime(SONRA);
    const o = await onayla('A', r);
    assert.equal(o.status, 409, metni(o.data));
    assert.match(metni(o.data), /gün değişti.*yeni kart/);
    assert.equal(iz(), once);
    // Kapanan kart ikinci denemede de uygulanmaz.
    assert.notEqual((await onayla('A', r)).status, 200);
    assert.equal(iz(), once);
    const yeni = await sor('A', cumle);
    assert.equal(deger(yeni, 'Tarih'), 'bugün (27.12.2026)');
    assert.equal((await onayla('A', yeni)).status, 200);
    assert.notEqual(iz(), once);
  });
});
test('aynı gün içinde onaylanan para kartı uygulanır', async (t) => {
  for (const cumle of PARA) await t.test(cumle, async () => {
    await kur({ saat: yerelAn('2026-12-26T23:57:00') });
    const r = await sor('A', cumle);
    mock.timers.setTime(Date.parse(yerelAn('2026-12-26T23:59:30')));
    assert.equal((await onayla('A', r)).status, 200);
  });
});
test('gruptaki tek para işi bile gün değişince bütün grubu durdurur', async () => {
  await kur({ saat: GECE });
  const r = await sor('A', 'calpolün fiyatını 90 yap ve selçuğa 100 lira nakit ödeme yaptık');
  assert.equal(r.onaylar?.length, 2, metni(r));
  const once = iz();
  mock.timers.setTime(SONRA);
  assert.equal((await onayla('A', r)).status, 409);
  assert.equal(iz(), once);
});
test('hizmetin önerdiği tarihsiz gider de gece yarısından sonra yazılmaz; günü yazılı gider kendi gününe yazılır', async () => {
  for (const [tarih, durum] of [[undefined, 409], ['2026-12-26', 200]]) {
    await kur({ saat: GECE });
    davranis = (a) => a('degisiklik_oner', { islemler: [{ islem: 'gider.ekle', girdi: { kategori: 'diger', tutar: 200, aciklama: 'Kargo', ...(tarih && { tarih }) } }] });
    const r = await sor('A', 'şunu halleder misin');
    assert.equal(r.onaylar?.length, 1, metni(r));
    mock.timers.setTime(SONRA);
    const o = await onayla('A', r);
    assert.equal(o.status, durum, metni(o.data));
    assert.deepEqual(db.prepare('SELECT tarih FROM giderler WHERE tutar = 200').all().map((g) => g.tarih), tarih ? [tarih] : []);
  }
});
test('güne bağlı olmayan kart gece yarısından sonra da onaylanabilir', async () => {
  await kur({ saat: GECE });
  const r = await sor('A', 'calpolün fiyatını 90 yap');
  mock.timers.setTime(SONRA);
  assert.equal((await onayla('A', r)).status, 200);
  assert.equal(db.prepare('SELECT satis_fiyati f FROM ilaclar WHERE id = ?').get(x.u.calpol).f, 90);
});
