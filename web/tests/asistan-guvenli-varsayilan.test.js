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
  izinler.kucukDuzeltmeYaz(1, oto, admin);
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
// ---- K1: yanıt ile kartın durumu çelişmez ----
const RETLER = ['hayır', 'Hayır!', 'yok', 'olmaz', 'yok olmaz', 'yok sil onu', 'istemem', 'değiştirme kalsın', 'onaylamıyorum', 'reddediyorum', 'fikrimi değiştirdim', 'kararımı değiştirdim', 'vazgectm', 'vazgeçtmi', 'vaz geçtim',
  'yanlış oldu', 'öyle değil', 'beğenmedim', 'hayır istediğim bu değil', 'hayır ben öyle bir şey istemedim ki', 'parolün rafını değiştirme', 'hepsini onayla', 'onayla'];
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
  'kasımda': null, 'geçtiğimiz hafta': null, 'geçen ay': null, 'ayın başında': null, '30 şubatta': 'yok', '31.11.2026': 'yok', '28 aralıkta': null, 'yarın': null, '2 hafta önce': null, 'yılbaşında': null, '2025te': null };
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
