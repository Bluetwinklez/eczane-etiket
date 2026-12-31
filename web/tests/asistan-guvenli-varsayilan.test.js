// Kelime listesine değil güvenli varsayılana dayanan kurallar kalıp hâlinde sınanır: ret sözü ile kart, yazma aracı ile tarih sözü,
// sıradan sözcük olan soyadı ile ek çaprazı. Tarih 26 Aralık 2026'ya (cumartesi) sabittir.
const { test, before, after, beforeEach, mock } = require('node:test');
// Zaman modülü de sabit tarihi görsün diye öteki dosyalardan önce kurulur.
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T09:00:00Z') });
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { sinavKur, ekle, GUN } = require('./asistanSinavi');
const { kilitAyarla } = require('../server/donemKilidi');
const app = require('../server/app');
const { db } = require('../server/db');
const izinler = require('../server/asistan/izinler');
const { yazmaAnla, tarihDenetimi } = require('../server/asistan/yazmaAnla');
const { kaydiOlustur } = require('../server/asistan/aracKaydi');
const { kimlikHaritasi } = require('../server/asistan/kimlikHaritasi');

const ORTAM = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'ECZAM_AI_ANAHTAR_DOSYASI'];
const onceki = ORTAM.map((ad) => [ad, process.env[ad]]);
let sunucu, x, c, giden, davranis;
// Bekleyen kart sınırı kullanıcı başınadır; önceki sınamanın kartları kapatılmadan yenisine geçilmez.
let acik = [];

before(async () => {
  for (const ad of ORTAM) delete process.env[ad];
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'deneme-anahtari', ECZAM_AI_ANAHTAR_DOSYASI: join(tmpdir(), `eczam-deneme-bos-${process.pid}`) });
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

// Onay rotaları kullanıcı başına dakikada 30 istek alır: her sınama bir dakikadan fazla ileridedir.
async function kur({ oto = false, serbest = true, ikiSube = false } = {}) {
  mock.timers.tick(61_000);
  for (const [istemci, kimlik] of acik) { app.locals.apiSinirlayici.sifirla(); await istemci.onay('/api/asistan/vazgec', { onayKimligi: kimlik }); }
  acik = [];
  app.locals.apiSinirlayici.sifirla();
  x = sinavKur({ ikiSube });
  // Adı "Parol" ile başlayan ikinci ürün: "parol 500" yazılınca hangi ürün olduğu bellidir, yalnız "parol" yazılınca değildir.
  x.u.plus = ekle('ilaclar', { ad: 'Parol Plus 250 mg', kritik_stok: 1, satis_fiyati: 55, alis_fiyati: 40 });
  x.u.calpol = ekle('ilaclar', { ad: 'Calpol 120 mg', kritik_stok: 1, satis_fiyati: 80, alis_fiyati: 50, barkod: '8690000000777' });
  x.u.ventolin = ekle('ilaclar', { ad: 'Ventolin inhaler', kritik_stok: 2, satis_fiyati: 100, alis_fiyati: 70 });
  x.u.dolorex = ekle('ilaclar', { ad: 'Dolorex 50 mg', kritik_stok: 2, satis_fiyati: 90, alis_fiyati: 60 });
  kilitAyarla(GUN.oncekiAySonu);
  c = {};
  for (const [k, rol] of [['K', 'kasiyer'], ['E', 'eczaci'], ['A', 'admin']]) c[k] = await girisliIstemci(sunucu.base, rol);
  const admin = db.prepare("SELECT * FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  izinler.izinleriYaz(1, izinler.izinleriOku(1).surum, { admin: [], eczaci: [], kasiyer: [] });
  izinler.serbestSohbetYaz(1, serbest, admin);
  izinler.yetkiYaz(1, oto ? 'kucuk' : 'sor', admin);
}
// "a >> b": takip cümlesi. Önceki sorular ve yanıtlar ekrandaki gibi birlikte gönderilir.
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
const TABLOLAR = ['ilaclar', 'ilac_stok', 'ilac_partileri', 'stok_hareketleri', 'faturalar', 'tedarikciler', 'tedarikci_hareketleri', 'musteriler', 'cari_hareketler', 'giderler', 'gorevler', 'satislar',
  'kasa_hareketleri', 'kasa_kapanislari', 'siparisler', 'siparis_kalemleri', 'kampanyalar', 'nobetler', 'satis_hedefleri', 'asistan_islemleri', 'fiyat_gecmisi', 'vardiya_notlari'];
const varolan = () => TABLOLAR.filter((t) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t));
const iz = () => JSON.stringify(varolan().map((t) => db.prepare(`SELECT * FROM ${t}`).all()));
const alan = (ad) => (id) => db.prepare(`SELECT ${ad} AS d FROM ilaclar WHERE id = ?`).get(id).d;
const fiyat = alan('satis_fiyati');
const stok = (id) => db.prepare('SELECT COALESCE(SUM(stok), 0) s FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).s;
const kartlar = (veri) => (veri.onaylar ?? []).map((k) => [k.hedef, ...(k.fark ?? []).map((f) => `${f.alan}: ${f.once} → ${f.sonra}`)].join(' | '));
const metni = (veri) => JSON.stringify(veri).replace(/\\n/g, ' ');

// Değişmemeli: ne kart, ne sormadan uygulama, ne de dış hizmete giden bir istek.
async function degismez(rol, cumle, desen) {
  const once = iz();
  giden.length = 0;
  const r = await sor(rol, cumle);
  const ad = `${cumle}\n${metni(r).slice(0, 600)}`;
  assert.equal(r.onaylar, undefined, ad);
  assert.equal(r.tamamlananlar, undefined, ad);
  assert.equal(iz(), once, ad);
  if (desen) assert.match(metni(r), desen, ad);
  return r;
}
// Tam olarak yazılan kartlar çıkar (kayıt, alan, eski ve yeni değer); onaydan sonra okunan değer beklenendir.
async function kartli(rol, cumle, beklenen, sonra, { uyari } = {}) {
  const once = iz();
  const r = await sor(rol, cumle);
  const ad = `${cumle}\n${metni(r).slice(0, 900)}`;
  assert.equal(r.tamamlananlar, undefined, ad);
  const k = kartlar(r);
  assert.equal(k.length, beklenen.length, ad);
  beklenen.forEach((parcalar, i) => { for (const p of parcalar) assert.ok(p instanceof RegExp ? p.test(k[i]) : k[i].includes(p), `${ad}\nbeklenen: ${p}`); });
  assert.equal(iz(), once, `onaydan önce kayıt değişti: ${ad}`);
  if (uyari === false) assert.ok(r.onaylar.every((o) => !o.uyarilar), ad);
  else if (uyari) assert.match(JSON.stringify(r.onaylar.map((o) => o.uyarilar)), uyari, ad);
  if (sonra) {
    const o = await onayla(rol, r);
    assert.equal(o.status, 200, `${ad}\n${JSON.stringify(o.data)}`);
    for (const [oku, deger] of sonra) assert.deepEqual(oku(), deger, ad);
  }
  return r;
}
const hepsi = (baslik, cumleler, isle, ayar) => test(baslik, async (t) => {
  for (const satir of cumleler) {
    const [ad] = [satir].flat();
    await t.test(ad, async () => { await kur(ayar); await isle(satir); });
  }
});
// oku: kart açılmadan yanıt beklenir.
const oku = (rol, cumle, desen, degil) => sor(rol, cumle).then((r) => {
  assert.equal(r.onaylar, undefined, `${cumle}\n${metni(r).slice(0, 700)}`);
  assert.match(metni(r), desen, cumle);
  if (degil) assert.doesNotMatch(metni(r), degil, cumle);
  return r;
});

// ---- K1: yanıt ile kartın durumu çelişmez ----
const RETLER = ['hayır', 'Hayır!', 'yok', 'olmaz', 'yok olmaz', 'yok sil onu', 'istemem', 'değiştirme kalsın', 'onaylamıyorum', 'reddediyorum', 'fikrimi değiştirdim', 'kararımı değiştirdim', 'vazgectm', 'vazgeçtmi', 'vaz geçtim',
  'yanlış oldu', 'öyle değil', 'beğenmedim', 'hayır istediğim bu değil', 'hayır ben öyle bir şey istemedim ki', 'parolün rafını değiştirme', 'onaylamıyorum, kalsın', 'onaylama', 'onaylamadım', 'tamam vazgeç'];
hepsi('kart varken gelen ret sözü ve "değiştirmedim" diyen her yanıt kartı kapatır', RETLER, async (cumle) => {
  const ilk = await sor('A', 'calpolün fiyatını 90 yap');
  assert.equal(ilk.onaylar.length, 1);
  const r = await sor('A', cumle);
  assert.equal(r.kartlarKapandi, true, `${cumle}: ${r.yanit}`);
  assert.match(r.yanit, /kapatıldı/);
  assert.notEqual((await onayla('A', ilk)).status, 200, cumle);
  assert.equal(fiyat(x.u.calpol), 80);
});
hepsi('ret olmayan söz kartı kapatmaz', ['gerek yok demedim', 'vazgeçmedim', 'dün kaç satış yaptık', 'yok satan ürünler hangileri', 'calpol var mı yok mu', 'parolün rafı nerede'], async (cumle) => {
  const ilk = await sor('A', 'calpolün fiyatını 90 yap');
  const r = await sor('A', cumle);
  assert.equal(r.kartlarKapandi, undefined, `${cumle}: ${r.yanit}`);
  assert.doesNotMatch(r.yanit, /değişmedi|değiştirmedim|kapatıldı/);
  assert.equal((await onayla('A', ilk)).status, 200, cumle);
});
const ONAYLAR = ['onayla', 'Onaylıyorum.', 'hepsini onayla', 'kartı onayla', 'evet', 'Evet!', 'tamam', 'tamamdır', 'yap', 'evet yap', 'tamam yap', 'olur', 'kabul', 'kabul ediyorum', 'uygula', 'okey', 'evet onaylıyorum', 'onay veriyorum', 'hepsini uygula', 'onaylar mısın?'];
hepsi('yazılı onay kaydı değiştirmez; kart açık kalır ve düğmeyle uygulanır', ONAYLAR, async (cumle) => {
  const ilk = await sor('A', 'calpolün fiyatını 90 yap');
  const r = await degismez('A', cumle, /Yazıyla onay alamam.*“Onayla” düğmesine dokunun/);
  assert.equal(r.kartlarKapandi, undefined);
  assert.doesNotMatch(r.yanit, /kapatıldı|yeniden yazın/);
  assert.equal(giden.length, 0);
  assert.equal(fiyat(x.u.calpol), 80);
  assert.equal((await onayla('A', ilk)).status, 200);
  assert.equal(fiyat(x.u.calpol), 90);
});
hepsi('kart yokken yazılı onay olmayan karta yönlendirmez', ONAYLAR, async (cumle) => {
  const r = await degismez('A', cumle);
  assert.doesNotMatch(r.yanit, /düğmesine dokunun|Kart açık/);
  if (/onayl|hepsini/i.test(cumle)) assert.match(r.yanit, /Onay bekleyen bir kart yok/);
});
test('yazılı onaydan sonra "onaylamıyorum" kartı kapatır; kapanan kart onaylanamaz', async () => {
  await kur();
  const ilk = await sor('A', 'calpolün fiyatını 90 yap');
  await sor('A', 'onayla');
  assert.equal((await sor('A', 'onaylamıyorum')).kartlarKapandi, true);
  assert.equal((await onayla('A', ilk)).status, 404);
  assert.equal(fiyat(x.u.calpol), 80);
  await oku('A', 'onayla', /Onay bekleyen bir kart yok/, /düğmesine/);
});
test('asistanın sorusuna verilen "evet" bekleyen kartın onayı sayılmaz, kartı da kapatmaz', async () => {
  await kur();
  const ilk = await sor('A', 'calpolün fiyatını 90 yap');
  const r = await c.A.post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin: 'calpol nasıl', serbest: true }, { rol: 'asistan', metin: 'Calpol 120 mg stokunu göstereyim mi?', serbest: true }, { rol: 'kullanici', metin: 'evet', serbest: true }] });
  assert.doesNotMatch(r.data.yanit, /Yazıyla onay alamam/);
  assert.equal(r.data.kartlarKapandi, undefined);
  assert.equal((await onayla('A', ilk)).status, 200);
});
test('retle başlayan düzeltme eski kartı kapatır, yenisini açar', async () => {
  await kur();
  const ilk = await sor('A', 'calpolün fiyatını 90 yap');
  const r = await sor('A', 'calpolün fiyatını 90 yap >> hayır 60 yap');
  assert.equal(r.kartlarKapandi, true);
  assert.equal(r.onaylar.length, 1);
  assert.notEqual((await onayla('A', ilk)).status, 200);
  assert.equal((await onayla('A', r)).status, 200);
  assert.equal(fiyat(x.u.calpol), 60);
});

// ---- K2: sıradan sözcük olan soyadı ----
const SOYADLAR = ['Demir', 'Kara', 'Deniz', 'Güneş', 'Kaya', 'Yıldız', 'Uzun', 'Sarı', 'Altın', 'Toprak'];
const EKLER = { "'e": 'nasıl davranmalıyım', "'a": 'nasıl davranmalıyım', "'yla": 'nasıl konuşmalıyım', "'in": 'ilacı bitmiş nasıl anlatmalıyım', "'dan": 'nasıl özür dilerim', '': 'çok sinirli ona ne desem', 'e': 'nasıl davranmalıyım', 'ın': 'annesine ne desem' };
test('soyadı sıradan bir sözcük de olsa dışarı gitmez', async () => {
  await kur();
  for (const soyad of SOYADLAR) ekle('musteriler', { ad_soyad: `Veli ${soyad}` });
  for (const soyad of SOYADLAR) for (const [ek, devam] of Object.entries(EKLER)) for (const yazim of [soyad, soyad.toLocaleLowerCase('tr-TR')]) for (const on of ['', 'sence ']) {
    const cumle = `${on}${yazim}${ek} ${devam}`;
    const giden = kimlikHaritasi({}).maskele(cumle);
    assert.ok(!giden.toLocaleLowerCase('tr-TR').includes(soyad.toLocaleLowerCase('tr-TR')), `${cumle} -> ${giden}`);
  }
});
hepsi('soyadı uçtan uca da gizlenir', ["Demir'e nasıl davranmalıyım", 'Demir çok sinirli ona ne desem', "Kara'yla nasıl konuşmalıyım"], async (cumle) => {
  ekle('musteriler', { ad_soyad: 'Oya Kara' });
  await sor('A', cumle);
  assert.doesNotMatch(giden.join(' ').toLocaleLowerCase('tr-TR'), /demir|kara/);
});
test('ürün ya da firma olduğu kanıtlı söz olduğu gibi kalır', async () => {
  await kur();
  for (const soyad of [...SOYADLAR, 'Gül', 'Selçuk']) ekle('musteriler', { ad_soyad: `Veli ${soyad}` });
  for (const cumle of ['demir ilacı nasıl içilir', 'deniz ürünleri alerjisi nedir', 'gül suyu nasıl tanıtılır', 'uzun süre güneş kremi sürmek gerekir mi', 'selçuk ecza ile nasıl pazarlık edilir']) {
    assert.equal(kimlikHaritasi({}).maskele(cumle), cumle);
  }
});

// ---- K3: her yazma aracı ile tarih sözü çaprazı ----
// Yeni bir yazma aracı eklenince buraya örnek cümlesi (cümleden açılmıyorsa girdisi) yazılmadan sınama geçmez.
const ORNEK = {
  'gider.ekle': '200 lira kargo gideri ekle', 'fatura.vade-degistir': 'SEL2026001 faturasının vadesini 15 ocak yap', 'fatura.tarih-degistir': 'SEL2026001 faturasının tarihini 20.12.2026 yap',
  'fatura.toplam-degistir': 'SEL2026001 faturasının toplamını 500 yap', 'fatura.not-ekle': 'SEL2026001 faturasına not ekle: kontrol edildi', 'fatura.onaylandi-yap': 'SEL2026001 faturasını onayla',
  'urun.kritik-stok-degistir': 'calpolün kritik stoğunu 5 yap', 'urun.raf-degistir': 'calpolün rafını A5 yap', 'urun.fiyat-degistir': 'calpolün fiyatını 90 yap', 'urun.ad-degistir': 'calpolün adını Calpol Yeni yap',
  'urun.barkod-degistir': 'calpolün barkodunu 8690000000999 yap', 'urun.alis-fiyati-degistir': 'calpolün alış fiyatını 60 yap', 'urun.kategori-degistir': 'calpolün kategorisini Vitamin yap',
  'gorev.ekle': 'çarşıdan malzeme al diye görev ekle', 'stok.duzelt': 'calpolün stoğunu 5 yap sayım farkı', 'urun.toplu-fiyat': 'bütün ürünlere %10 zam yap', 'tedarikci.duzenle': 'nevzat ecza telefonunu 0312 555 00 22 yap',
  'odeme.ekle': 'selçuğa 500 lira havale yaptık', 'gorev.duzenle': '1 numaralı görevi tamamla', 'gorev.sil': '1 numaralı görevi sil', 'not.ekle': 'vardiya notu yaz: kapı bozuk', 'nobet.ekle': '3 ocak nöbet ekle',
  'nobet.tasi': '27 aralık nöbetini 28 aralığa al', 'kalite.sicaklik': 'dolap 5 derece yaz', 'kampanya.oran': 'dermokozmetik kampanyasını %15 yap', 'rapor.hedef': 'ciro hedefini 90000 yap', 'kasa.kapat': 'kasayı 700 lira ile kapat',
  'satis.iptal': '6 numaralı satışı iptal et yanlış ürün', 'musteri.ekle': 'yeni müşteri ekle Nisan Kaya 0532 000 00 00', 'musteri.duzenle': 'ayşe yılmaz telefonunu 0532 000 00 01 yap', 'veresiye.tahsilat': 'mehmet demir 50 lira ödedi',
  'hatirlatma.ertele': 'ayşe yılmaz hatırlatmasını 10 gün sonraya kur', 'malkabul.ekle': 'SEL2026001 faturasını stoğa al', 'siparis.urun-ekle': 'siparişe 5 adet calpol ekle', 'siparis.kalem-cikar': 'siparişten calpolü çıkar',
  'siparis.taslak-olustur': 'selçuk ecza için sipariş taslağı yap', 'etiket.kuyruga-ekle': 'calpol için 5 etiket bas',
  'fatura.no-degistir': { fatura_id: 1, fatura_no: 'SEL9' }, 'fatura.belge-tipi-degistir': { fatura_id: 1, belge_tipi: 'iade' }, 'fatura.kalem-bagla': { fatura_id: 1, sira: 1, ilac_id: 1 },
  'not.durum': { not_id: 1, durum: 'tamamlandi' }, 'gider.duzenle': { gider_id: 1, tutar: 300 }, 'istek.ekle': { musteri_adi: 'Ali', urun_adi: 'Calpol' } };
// Metin araçlarında söz metnin parçasıdır; tarihli araçlarda yazılan gün kayda geçer.
const METIN = ['gorev.ekle', 'not.ekle', 'fatura.not-ekle'];
const TARIHLI = ['fatura.vade-degistir', 'fatura.tarih-degistir', 'nobet.ekle', 'nobet.tasi', 'rapor.hedef', 'hatirlatma.ertele'];
const GUNLER = { 'dün': '2026-12-25', 'dünkü': '2026-12-25', 'evvelki gün': '2026-12-24', '3 gün önce': '2026-12-23', '25inde': '2026-12-25', 'geçen pazartesi': '2026-12-21', '20.12.2026': '2026-12-20', '5 aralıkta': '2026-12-05',
  'kasımda': null, 'geçtiğimiz hafta': null, 'geçen ay': null, 'ayın başında': null, '30 şubatta': 'yok', '31.11.2026': 'yok', '28 aralıkta': null, 'yarın': null, '2 hafta önce': null, 'yılbaşında': null, '2025te': null,
  '05.12 tarihinde': '2026-12-05', '05.12 de': '2026-12-05', "05.12'de": '2026-12-05', '05.12': '2026-12-05', '24.12 günü': '2026-12-24', 'evvelsi akşam': '2026-12-24', 'evvelki sabah': '2026-12-24', 'evvelsi gece': '2026-12-24', 'dünki': '2026-12-25', 'dünkinin': '2026-12-25',
  'bayramda': null, 'kurban bayramında': null, 'tatilde': null, 'arifede': null, 'ramazanda': null, 'evvelsi hafta': null };
test('her yazma aracında tarih sözü ya kayda geçer ya sorulur; hiçbir iş sessizce bugüne yazılmaz', async (t) => {
  await kur();
  const user = db.prepare("SELECT * FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  user.sube_id = 1;
  db.prepare('UPDATE gorevler SET id = 1').run();
  const araclar = kaydiOlustur().listele(user).filter((a) => a.tur === 'yazma').map((a) => a.ad);
  assert.deepEqual(araclar.filter((ad) => !ORNEK[ad]), [], 'örnek cümlesi olmayan yazma aracı var');
  for (const ad of araclar) await t.test(ad, () => {
    const ornek = ORNEK[ad];
    if (typeof ornek !== 'string') {
      assert.equal(tarihDenetimi('bunu düzelt', { ad, girdi: ornek }), null);
      for (const soz of Object.keys(GUNLER)) assert.ok(tarihDenetimi(`${soz} bunu düzelt`, { ad, girdi: ornek }), soz);
      return;
    }
    const temel = yazmaAnla(user, ornek).islemler;
    assert.deepEqual(temel.map((i) => i.ad), [ad]);
    assert.deepEqual(yazmaAnla(user, `bugün ${ornek}`)?.islemler?.map((i) => i.ad) ?? [ad], [ad]);
    for (const [soz, gun] of Object.entries(GUNLER)) {
      const cumle = `${soz} ${ornek}`;
      const r = yazmaAnla(user, cumle);
      const ileti = `${cumle}: ${JSON.stringify(r)}`;
      if (METIN.includes(ad)) assert.equal(r.islemler.length, 1, ileti);
      else if (ad === 'gider.ekle' && gun && gun !== 'yok') { assert.equal(r.islemler[0].girdi.tarih, gun, ileti); assert.equal(r.islemler[0].girdi.aciklama, 'Kargo', ileti); }
      else if (TARIHLI.includes(ad) && gun !== 'yok') { if (r?.islemler && ad !== 'rapor.hedef') assert.deepEqual(r.islemler[0].girdi, temel[0].girdi, ileti); }
      else { assert.equal(r?.islemler, undefined, ileti); if (r) assert.match(r.yanit, /yalnız bugüne|hangi güne yazılsın|diye bir gün yok|Yalnız bugünkü|hangi|Hangi|toplu değişiklik hazırlayamam|gününü de yazın|yeni gününü yazın|sayısının ne olduğunu anlayamadım/, ileti); }
    }
  });
});
hepsi('tarih sözü uçtan uca: kart açılmaz, neden söylenir', [['dünkü kasayı 700 lira ile kapat', /yalnız bugüne.*Kasa Kapanışı/], ['dün selçuğa 500 lira havale yaptık', /yalnız bugüne/], ['dün selçuğa 500 lira ödeme gir', /yalnız bugüne/],
  ['dün ayşe yılmaz 50 lira ödedi', /yalnız bugüne/], ['kasımda 200 lira kargo gideri ekle', /hangi güne yazılsın/], ['30 şubatta 200 lira kargo gideri ekle', /diye bir/], ['28 aralıkta 200 lira kargo gideri ekle', /daha gelmedi/],
  ['5 ocakta 200 lira kargo gideri ekle', /hangi güne yazılsın/], ['dün 200 lira kargo gideri ekle ve 300 lira yemek gideri ekle', /Aynı güne mi/]], ([cumle, desen]) => degismez('A', cumle, desen));
hepsi('gider yazılan güne işlenir ve kart tarihi gösterir', [['evvelki gün 200 lira kargo gideri ekle', '24.12.2026'], ["25'inde 200 lira kargo gideri ekle", '25.12.2026'], ['200 lira kargo gideri ekle', '26.12.2026']],
  ([cumle, gun]) => kartli('A', cumle, [[`Tarih: — → ${gun}`, 'Açıklama: — → Kargo']]));
test('dış hizmetin önerdiği kart da aynı tarih denetiminden geçer', async () => {
  await kur();
  const oner = async (cumle, kartVar) => {
    davranis = (a) => a('degisiklik_oner', { islemler: [{ islem: 'urun.fiyat-degistir', girdi: { ilac_id: x.u.calpol, satis_fiyati: 90 } }] });
    const r = await sor('A', cumle);
    assert.equal(giden.length, 1, metni(r));
    assert.equal(r.onaylar?.length, kartVar ? 1 : undefined, metni(r));
    giden = [];
  };
  await oner('calpol reyonunda raf kağıtlarını yenileyiver ekle', true);
  await oner('dün calpol reyonunda raf kağıtlarını yenileyiver ekle', false);
});
test('adında gün ya da ay geçen kişi tarih sayılmaz', async () => {
  await kur();
  const id = ekle('musteriler', { ad_soyad: 'Nisan Pazar' });
  ekle('cari_hareketler', { musteri_id: id, sube_id: 1, kullanici_id: 1, tip: 'borc', tutar: 100 });
  await kartli('A', 'nisan pazar 40 lira ödedi', [['Nisan Pazar']]);
  await degismez('A', 'dün nisan pazar 40 lira ödedi', /“dün” geçiyor/);
});

// ---- K4: okumada tarih ----
const TL = (n) => new RegExp(`${n.replace('.', '\\.')},00 TL`);
// Her güne ayrı tutar: yanıttaki toplam hangi günlerin alındığını gösterir.
function gunluk() {
  for (const t of ['satis_odemeleri', 'iade_kalemleri', 'iadeler', 'satis_kalemleri', 'kasa_kapanislari', 'satislar', 'giderler']) db.exec(`DELETE FROM ${t}`);
  const gunler = { '2026-08-10': 1, '2026-09-10': 2, '2026-10-10': 4, '2026-11-25': 8, '2026-12-01': 16, '2026-12-04': 32, '2026-12-15': 64, '2026-12-24': 128, '2026-12-25': 256, '2026-12-26': 512 };
  for (const [gun, tutar] of Object.entries(gunler)) {
    const id = ekle('satislar', { sube_id: 1, kullanici_id: 1, ara_toplam: tutar * 1000, toplam_tutar: tutar * 1000, odeme_tipi: 'nakit', tarih: `${gun} 08:00:00` });
    const [ilac_id, ilac_adi] = gun < '2026-12' ? [x.u.dolorex, 'Dolorex 50 mg'] : [x.u.calpol, 'Calpol 120 mg'];
    ekle('satis_kalemleri', { satis_id: id, ilac_id, ilac_adi, adet: 1, birim_fiyat: tutar * 1000, alis_fiyati: 0, ara_toplam: tutar * 1000 });
    ekle('stok_hareketleri', { ilac_id, sube_id: 1, tip: 'cikis', adet: 1, aciklama: `Satış #${id}`, tarih: `${gun} 08:00:00` });
    ekle('giderler', { sube_id: 1, kategori: 'diger', aciklama: 'Deneme', tutar: tutar * 1000, tarih: gun });
  }
}
hepsi('okumada tarih aralığı yazıldığı gibi alınır, tersi düzeltilir', [['15 aralık - 4 aralık arası satış', '96.000'], ['15-4 aralık satışları', '96.000'], ['10 aralık - 20 kasım arası ne kadar sattık', '56.000'],
  ['ağustos ile kasım arası satış', '15.000'], ['ağustostan kasıma kadar ne kadar sattık', '15.000'], ['1 aralıktan bugüne satış', '1008.000'], ['dünden önceki gün ne kadar sattık', '128.000'],
  ['aralıkta masrafımız', '1008.000'], ['dün ne kadar masraf yaptık', '256.000'], ['kasımda masraflar', '8.000']], async ([cumle, tutar]) => {
  gunluk();
  await oku('A', cumle, TL(tutar === '1008.000' ? '1.008.000' : tutar));
});
hepsi('olmayan tarih başka döneme düşmez', ['31.02.2026 satışları', '32.12.2026 ne kadar sattık', '31 şubat satışları', '31 kasımda gider ne kadar', '31.02.2026 nöbet kimde'], async (cumle) => {
  gunluk();
  await oku('A', cumle, /diye bir tarih yok/, /\d,00 TL/);
});
hepsi('en çok satanlar yazılan aya göredir', [['aralıkta en çok satanlar', /Calpol/, /Dolorex/], ['geçen ay en çok satanlar', /Dolorex/, /Calpol/]], async ([cumle, var_, yok]) => {
  gunluk();
  await oku('A', cumle, var_, yok);
});

// ---- Okuma: yazılan ürün, gün ve kayıt sessizce yok sayılmaz ----
hepsi('ürünün kârı ürüne özeldir', [['geçen ay calpolden kârımız', /Calpol 120 mg.*satış yok/], ['dolorex geçen ay kâr', /Dolorex 50 mg.*8\.000,00 TL/]], async ([cumle, desen]) => {
  gunluk();
  await oku('A', cumle, desen);
  await oku('K', cumle, /göremez|yetkiniz yok/, /8\.000/);
});
hepsi('ürün adı geçen soruya bütün ürünlerin toplamı verilmez', ['calpol giderleri', 'calpol siparişi nerede kaldı', 'calpol bugün ne kadar ciro yaptı', 'calpol geçen ay kaç satış'], async (cumle) => {
  gunluk();
  await oku('A', cumle, /Calpol/);
});
hepsi('nöbet ve vardiya yazılan güne süzülür', [['bu gece nöbetçi kim', '26.12.2026', /kayıtlı nöbet yok/], ['salı günü nöbet kimde', '29.12.2026', /kayıtlı nöbet yok/], ['yılbaşında nöbet kimde', '01.01.2027', /kayıtlı nöbet yok/], ['yarın nöbet kimde', '27.12.2026', /1 kayıt/],
  ['pazar günü kim çalışıyor', '27.12.2026', /1 kayıt/], ['27 aralıkta kim çalışıyor', '27.12.2026', /1 kayıt/], ['pazartesi kim çalışıyor', '28.12.2026', /vardiya yazılmamış|kayıt yok/i], ['haftanın vardiyası', '27.12.2026', /1 kayıt/]], async ([cumle, gun, desen]) => {
  // Nöbetçi ve çalışan yalnız ayın 27'sindedir; başka günün sorusuna o kayıt verilmez.
  await oku('A', cumle, desen, gun.startsWith('27') ? undefined : /27\.12\.2026/);
});
hepsi('son fatura, indirim ve en yüksek fiyat', [['son fatura kaç lira', /SEL2026002.*3\.150,00 TL/], ['en yeni fatura kimin', /SEL2026002.*Selçuk/], ['hangi ürünler indirimde', /Dermokozmetik/], ['fiyatı en yüksek ilaç', /Effaclar jel, 890,00 TL/],
  ['nurofen kaç tane var', /“nurofen” adında bir ürün bulamadım/]], ([cumle, desen]) => oku('A', cumle, desen));
test('yapılan ödemeler döneme ve firmaya göre gösterilir; kasiyer göremez', async () => {
  await kur();
  const ode = (tedarikci_id, tutar, gun, ek) => ekle('tedarikci_hareketleri', { tedarikci_id, sube_id: 1, tip: 'odeme', odeme_sekli: 'havale', tutar, kullanici_id: 1, tarih: `${gun} 08:00:00`, ...ek });
  ode(x.t.selcuk, 700, '2026-12-25');
  ode(x.t.hedef, 300, '2026-12-10');
  ode(x.t.selcuk, 9000, '2026-11-10');
  await oku('A', 'bu ay ne kadar ödeme yaptık', /1\.000,00 TL/, /9\.000/);
  await oku('A', 'selçuğa bu ay ne kadar ödeme yaptık', /700,00 TL/, /300,00|9\.000/);
  await oku('A', 'dün yaptığımız ödemeler', /700,00 TL/, /300,00/);
  await oku('K', 'bu ay ne kadar ödeme yaptık', /yetkiniz yok/, /1\.000|700/);
});
test('başka şubenin adıyla başlayan ürün okunur, şubenin kaydı okunmaz', async () => {
  await kur({ ikiSube: true });
  db.prepare("UPDATE subeler SET ad = 'Güneş Eczanesi' WHERE id = ?").run(x.s2);
  ekle('ilaclar', { ad: 'Güneş Kremi SPF50', satis_fiyati: 345 });
  await oku('A', 'güneş kremi kaç lira', /345,00 TL/);
  await oku('A', 'güneş eczanesinin cirosu', /Yalnız kendi şubenizin|başka bir şubenizin/, /TL/);
  db.prepare("UPDATE ilaclar SET ad = 'Bebek Güneş Kremi' WHERE satis_fiyati = 345").run();
  await oku('A', 'güneş kremi kaç lira', /345,00 TL/);
});

// ---- K5: koşul ve nezaket ----
hepsi('koşul sözü kart açmaz', ['patron tamam derse calpolün fiyatını 90 yap', 'yeni liste çıkana kadar calpolün fiyatını 90 yap', 'patrona sorduktan sonra calpolün fiyatını 90 yap', 'sayımdan sonra calpolün fiyatını 90 yap',
  'zam gelmeden önce calpolün fiyatını 90 yap', 'patron uygunsa calpolün fiyatını 90 yap'], (cumle) => degismez('A', cumle, /koşul ya da ihtimal/));
hepsi('nezaket sözü koşul değildir', ['yapabilirsen', 'vaktin varsa', 'uygunsa', 'izin verirsen', 'kusura bakmazsan', 'rica etsem', 'bundan sonra'], (soz) => kartli('A', `${soz} calpolün fiyatını 90 yap`, [['Calpol', '80,00 TL → 90,00 TL']], [[() => fiyat(x.u.calpol), 90]]));
test('müşterinin adındaki söz koşul değildir', async () => {
  await kur();
  const id = ekle('musteriler', { ad_soyad: 'Aslı Yoksa' });
  ekle('cari_hareketler', { musteri_id: id, sube_id: 1, kullanici_id: 1, tip: 'borc', tutar: 100 });
  await kartli('A', 'Aslı Yoksa 40 lira ödedi', [['Aslı Yoksa', '40,00 TL']]);
  await degismez('A', 'aslı yoksa calpolün fiyatını 90 yap', /koşul ya da ihtimal/);
});

// ---- Yazma: günlük söyleyiş ----
hepsi('belirsiz yazma sorulur, tahminle kart açılmaz', [['hedefi 70 bin yap hedefi 80 bin yap', /iki ayrı değer/], ['ventolini 15e indir', /satış fiyatı mı, stok adedi mi/], ['ayşe yılmazın hesabına 150 lira yaz', /asistandan yapamam/], ['ayşe yılmazı 150 lira borçlandır', /asistandan yapamam/],
  ['calpol tezgahta 90 lira yazıyor bizdeki kaydı da ona uyduruver ekle', /anlayamadım/]], ([cumle, desen]) => degismez('A', cumle, desen));
hepsi('günlük söyleyişteki değişiklik doğru kayda yazılır', [
  ['calpol fiyatı 75 oldu', [['Calpol', '80,00 TL → 75,00 TL']], () => [fiyat(x.u.calpol), 75]],
  ['dolorexin alışı 65 satışı 92 olsun', [['Dolorex', 'Alış fiyatı: 60,00 TL → 65,00 TL'], ['Dolorex', 'Satış fiyatı: 90,00 TL → 92,00 TL']], () => [fiyat(x.u.dolorex), 92]],
  ['ventolin sayımda 9 çıktı stoğu düzelt', [['Ventolin', 'Stok: 0 → 9', 'Sayım farkı']], () => [stok(x.u.ventolin), 9]],
  ['calpolün rafını a1 yap sonra calpolün fiyatını 85 yap', [['Raf yeri: — → A1'], ['80,00 TL → 85,00 TL']], () => [fiyat(x.u.calpol), 85]],
  ['ayşe yılmazın telefonu 0542 111 22 33 oldu', [['Ayşe Yılmaz', '0542 111 22 33']], () => [db.prepare('SELECT telefon FROM musteriler WHERE id = ?').get(x.m.ayse).telefon, '0542 111 22 33']]
], async ([cumle, beklenen, sonuc]) => {
  await kartli('A', cumle, beklenen, [[() => sonuc()[0], sonuc()[1]]]);
});
test('art arda stok değişiklikleri sondan başa geri alınır; sırası bozulursa nedeni yazılır', async () => {
  await kur();
  const degistir = async (n) => {
    const o = await onayla('A', await sor('A', `parol 500 mg stoğunu ${n} yap sayım farkı`));
    assert.equal(o.status, 200, JSON.stringify(o.data));
    return db.prepare('SELECT MAX(id) n FROM asistan_islemleri').get().n;
  };
  const [ilk, ikinci] = [await degistir(10), await degistir(8)];
  const geri = async (no) => {
    const r = await sor('A', `${no} numaralı işlemi geri al`);
    return r.onaylar ? { ...r, sonuc: await onayla('A', r) } : r;
  };
  const erken = await geri(ilk);
  assert.match(metni(erken), new RegExp(`daha sonra yapılmış ${ikinci} numaralı.*sondan başa`));
  assert.equal(stok(x.u.parol), 8);
  await geri(ikinci);
  assert.equal(stok(x.u.parol), 10);
  await geri(ilk);
  assert.equal(stok(x.u.parol), 14);
});

// ---- Bugüne yazan para ve kasa kartları: gün kartta görünür, başka gün bugüne yazılmaz ----
const BUGUN = 'Tarih: — → bugün (26.12.2026)';
const borcu = (id) => db.prepare("SELECT ROUND(SUM(CASE WHEN tip = 'fatura' THEN tutar ELSE -tutar END), 2) b FROM tedarikci_hareketleri WHERE tedarikci_id = ?").get(id).b;
hepsi('bugüne yazan para ve kasa kartında gün yazar', [['selçuğa 100 lira nakit ödeme yaptık', 'Ödeme: — → 100,00 TL'], ['mehmet demir 75 lira ödedi', 'Tahsilat: — → 75,00 TL'], ['kasayı 500 lira ile kapat', 'Sayılan nakit: — → 500,00 TL']],
  async ([cumle, parca]) => {
    const r = await kartli('A', cumle, [[parca, BUGUN]]);
    assert.equal((await onayla('A', r)).status, 200);
    // Satır yalnız gösterimdir: işlem kaydına yazılmaz.
    assert.doesNotMatch(db.prepare('SELECT fark FROM asistan_islemleri ORDER BY id DESC LIMIT 1').get().fark ?? '', /bugün/);
  });
test('hizmetin önerdiği ödeme kartında da gün yazar', async () => {
  await kur();
  davranis = (a) => a('degisiklik_oner', { islemler: [{ islem: 'odeme.ekle', girdi: { tedarikci_id: x.t.selcuk, tutar: 100, odeme_sekli: 'havale' } }] });
  const r = await sor('A', 'selçuk depoya şu yüz lirayı bir geçiver ekle');
  if (r.onaylar) assert.ok(kartlar(r)[0].includes(BUGUN), metni(r));
  const { aracAkisiOlustur } = require('../server/asistan/aracAkisi');
  const user = db.prepare("SELECT * FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  const k = aracAkisiOlustur().calistir({ user: { ...user, sube_id: 1 }, alan: '', oturum: 'd' }, 'odeme.ekle', { tedarikci_id: x.t.selcuk, tutar: 100, odeme_sekli: 'havale' });
  assert.deepEqual(k.fark.at(-1), { alan: 'Tarih', once: '—', sonra: 'bugün (26.12.2026)' });
});
hepsi('başka güne ait ödeme, tahsilat ve kasa kapanışı bugüne kart açmaz', ['selçuğa 05.12 tarihinde 800 lira nakit ödeme yaptık', "05.12'de selçuğa 800 lira nakit ödeme yaptık", '05.12 de selçuğa 800 lira nakit ödeme yaptık', '05.12 selçuğa 800 lira nakit ödeme yaptık', '12.10 selçuğa 800 lira nakit ödeme yaptık',
  'mehmet demir evvelsi akşam 75 lira ödedi', 'evvelsi akşamın kasasını 500 lira ile kapat', 'evvelki gecenin kasasını 500 lira ile kapat', '24.12 kasasını 500 lira ile kapat', 'dünki kasayı 500 lira ile kapat', 'bayramda selçuğa 800 lira nakit ödeme yaptık', 'tatilde selçuğa 800 lira nakit ödeme yaptık'],
(cumle) => degismez('A', cumle, /yalnız bugüne/));
hepsi('bayramdan önceki ödeme de bugüne yazılmaz', ['bayramdan önce mehmet demir 75 lira ödedi', 'bayramdan önce selçuğa 800 lira nakit ödeme yaptık'], (cumle) => degismez('A', cumle, /yalnız bugüne|koşul/));
hepsi('tutar ve doz tarih sayılmaz', [['selçuğa 105.50 lira nakit ödeme yaptık', 'Ödeme: — → 105,50 TL'], ['selçuğa 12.50 lira nakit ödeme yaptık', 'Ödeme: — → 12,50 TL'], ['selçuğa 12.10 lira nakit ödeme yaptık', 'Ödeme: — → 12,10 TL'], ['selçuğa 05.12 lira nakit ödeme yaptık', 'Ödeme: — → 5,12 TL'],
  ['mehmet demir 10.12 tl ödedi', 'Tahsilat: — → 10,12 TL'], ['calpolün fiyatını 12.10 yap', '80,00 TL → 12,10 TL'], ['calpolün alışı 12.10 satışı 60 lira olsun', 'Satış fiyatı: 80,00 TL → 60,00 TL'], ['12.50 lira kargo gideri ekle', 'Tutar: — → 12,50 TL']], async ([cumle, parca]) => {
  const r = await sor('A', cumle);
  assert.ok(kartlar(r).some((k) => k.includes(parca)), metni(r).slice(0, 600));
});
test('dozunda nokta olan ürün tarih sayılmaz', async () => {
  await kur();
  ekle('ilaclar', { ad: 'Deneme 1.5 mg', satis_fiyati: 40, alis_fiyati: 30 });
  await kartli('A', 'deneme 1.5 mg fiyatını 45 yap', [['Deneme 1.5 mg', '40,00 TL → 45,00 TL']]);
});
test('adı Bayram olan müşteri tarih sayılmaz', async () => {
  await kur();
  const id = ekle('musteriler', { ad_soyad: 'Bayram Örnek' });
  ekle('cari_hareketler', { musteri_id: id, sube_id: 1, kullanici_id: 1, tip: 'borc', tutar: 100 });
  await kartli('A', 'bayram örnek 40 lira ödedi', [['Bayram Örnek', BUGUN]]);
});
hepsi('gider yeni tarih sözlerinde de doğru güne yazılır', [['05.12 tarihinde 200 lira kargo gideri ekle', '05.12.2026'], ['05.12 de 200 lira kargo gideri ekle', '05.12.2026'], ['evvelsi akşam 200 lira kargo gideri ekle', '24.12.2026'], ['dünki 200 lira kargo giderini ekle', '25.12.2026']],
  ([cumle, gun]) => kartli('A', cumle, [[`Tarih: — → ${gun}`, 'Açıklama: — → Kargo', '200,00 TL']]));
hepsi('dönemi belli olmayan gider sorulur', ['bayramda 200 lira kargo gideri ekle', 'tatilde 200 lira kargo gideri ekle'], (cumle) => degismez('A', cumle, /hangi güne yazılsın/));

// ---- Gider sorusunda tür, kişi ve gün ----
function giderler() {
  db.exec('DELETE FROM giderler');
  for (const [kategori, aciklama, tutar, tarih] of [['kira', 'Dükkân kirası', 15000, '2026-12-01'], ['fatura', 'Elektrik', 2350, '2026-12-10'], ['diger', 'Kargo', 240, '2026-12-25'], ['diger', 'Kargo', 60, '2026-12-05'], ['diger', 'Kargo', 999, '2026-11-05'], ['diger', 'Şubat temizliği', 500, '2026-12-12']]) ekle('giderler', { sube_id: 1, kategori, aciklama, tutar, tarih });
}
hepsi('gider sorusunda yazılan tür ve gün uygulanır', [['kargo gideri bu ay', '300'], ['kargo gideri bu ay kaç lira', '300'], ['geçen ay kargo gideri ne kadar', '999'], ['elektriğe bu ay ne kadar gider yazdık', '2.350'], ['elektriğe bu ay ne kadar harcadık', '2.350'], ['kira gideri bu ay', '15.000'],
  ['dün giderimiz ne kadardı', '240'], ['dün kargo gideri ne kadar', '240'], ['aralıkta masrafımız ne kadar oldu', '18.150'], ['bu ay ne kadar harcadık', '18.150'], ['eczane bu ay ne kadar harcadı', '18.150']], async ([cumle, tutar]) => {
  giderler();
  await oku('A', cumle, TL(tutar), tutar === '18.150' ? undefined : /18\.150/);
  await oku('K', cumle, /yetkiniz yok|göremez/, TL(tutar));
});
hepsi('kişi ya da bilinmeyen tür için bütün giderlerin toplamı verilmez', [['ayşe yılmaz bu ay ne kadar harcadı', /müşterinin toplam harcamasını/], ['cem örnek bu ay ne kadar harcadı', /müşterinin toplam harcamasını/], ['çiçekçi gideri bu ay ne kadar', /ayrı bir rakam bulamadım/], ['su gideri bu ay', /Kayıt yok/]], async ([cumle, desen]) => {
  giderler();
  await oku('A', cumle, desen, /\d,00 TL/);
});

// ---- Koşul, rica, varsayım ----
hepsi('sonradan söylenen koşul kart açmaz', ['calpolün fiyatını 90 yap ama önce patron onaylasın', 'calpolün fiyatını 90 yap müdür kabul edince', 'calpolün fiyatını 90 yap patron onaylasın', 'calpolün fiyatını 90 yap önce patrona sor', 'önce müdür baksın calpolün fiyatını 90 yap', 'patron onay verince calpolün fiyatını 90 yap'],
  (cumle) => degismez('A', cumle, /koşul ya da ihtimal/));
test('"önce" sıra bildiriyorsa koşul değildir', async () => {
  await kur();
  await kartli('A', 'önce calpolün fiyatını 90 yap', [['Calpol', '80,00 TL → 90,00 TL']]);
  await kartli('A', 'önce calpolün fiyatı 90 olsun', [['Calpol', '80,00 TL → 90,00 TL']]);
});
// "Küçük düzeltmeleri sormadan yap" açıkken bile soru biçimindeki istek kartla sorulur.
hepsi('soru biçimindeki rica kart açar, onaydan önce kayıt değişmez', [['ventolinin fiyatını 105,50 yapar mısın', '105,50 TL', () => fiyat(x.u.ventolin), 105.5], ['lütfen ventolinin fiyatını 105,50 yapar mısınız', '105,50 TL', () => fiyat(x.u.ventolin), 105.5], ['ventolinin fiyatını 105,50 yapabilir misin?', '105,50 TL', () => fiyat(x.u.ventolin), 105.5],
  ['ventolinin fiyatını 105,50 yapar mısın lütfen', '105,50 TL', () => fiyat(x.u.ventolin), 105.5], ['ventolinin rafını e5 yapar mısın', 'Raf yeri: — → E5', () => alan('raf_konumu')(x.u.ventolin), 'E5'], ['parol 500 mg 1 kutu kırıldı stoktan düş', 'Stok: 14 → 13', () => stok(x.u.parol), 13],
  ['parol 500 mg 1 kutu kırıldı, stoktan düşer misin', 'Stok: 14 → 13', () => stok(x.u.parol), 13], ['200 lira kargo gideri ekler misin', 'Tutar: — → 200,00 TL', () => db.prepare("SELECT tutar FROM giderler WHERE aciklama = 'Kargo'").get().tutar, 200]],
([cumle, parca, son, deger]) => kartli('A', cumle, [[parca]], [[son, deger]]), { oto: true });
hepsi('rica da koşul, tarih ve yetki denetiminden geçer', [['A', 'dün selçuğa 100 lira nakit ödeme girer misin', /yalnız bugüne/], ['A', 'patron onaylarsa ventolinin fiyatını 105 yapar mısın', /koşul/], ['K', 'ventolinin fiyatını 105 yapar mısın', /yetkiniz yok/]], ([rol, cumle, desen]) => degismez(rol, cumle, desen));
hepsi('varsayım sorusuna bugünkü kâr cevap verilmez', ['calpolün fiyatını 110 yapsak kârımız ne olur', 'calpolü 90 yapsak bu ay ne kadar kâr ederdik', 'calpole zam yapsak ciro ne kadar olurdu'], async (cumle) => {
  gunluk();
  await degismez('A', cumle, /Varsayımla/);
  await oku('A', cumle, /Varsayımla/, /\d,00 TL/);
});
hepsi('ürünün cirosu sorulunca o ürünün cirosu söylenir', ['bu ay calpol cirosu ne kadar', 'calpol 120 bu ay ne kadar ciro yaptı'], async (cumle) => {
  gunluk();
  await oku('A', cumle, /Calpol 120 mg.*Ciro: 1\.008\.000,00 TL/, /Kâr/);
  await oku('K', cumle, /yetkiniz yok|göremez/, /1\.008/);
});

// ---- Art arda "geri al" ----
test('art arda "geri al" sıradaki işleme geçer, kalmayınca söyler', async () => {
  await kur();
  const yap = async (cumle) => { const o = await onayla('A', await sor('A', cumle)); assert.equal(o.status, 200, `${cumle}: ${JSON.stringify(o.data)}`); };
  await yap('calpolün fiyatını 90 yap');
  await yap('ventolinin rafını e5 yap');
  await yap('parol 500 mg stoğunu 10 yap sayım farkı');
  await kartli('A', 'geri al', [['Parol 500', 'Stok: 10 → 14']], [[() => stok(x.u.parol), 14]]);
  await kartli('A', 'geri al', [['Ventolin', 'Raf yeri: E5 → —']], [[() => alan('raf_konumu')(x.u.ventolin) || '', '']]);
  await kartli('A', 'geri al', [['Calpol', '90,00 TL → 80,00 TL']], [[() => fiyat(x.u.calpol), 80]]);
  await degismez('A', 'geri al', /Geri alınacak başka işlem yok/);
});
test('geri alınamayan son iş atlanmaz: söylenir, önceki iş seçenek olur', async () => {
  await kur();
  await onayla('A', await sor('A', 'calpolün fiyatını 90 yap'));
  const once = borcu(x.t.selcuk);
  await onayla('A', await sor('A', 'selçuğa 100 lira nakit ödeme yaptık'));
  const r = await degismez('A', 'geri al', /geri alınamaz/);
  assert.equal(borcu(x.t.selcuk), once - 100);
  await kartli('A', r.secenekler[0].soru, [['Calpol', '90,00 TL → 80,00 TL']]);
});
hepsi('"hayırlı işler" ret değildir, bekleyen kart açık kalır', ['hayırlı işler', 'hayırlı işler olsun'], async (cumle) => {
  const ilk = await sor('A', 'calpolün fiyatını 90 yap');
  assert.notEqual((await sor('A', cumle)).kartlarKapandi, true);
  assert.equal((await onayla('A', ilk)).status, 200);
  assert.equal(fiyat(x.u.calpol), 90);
});
