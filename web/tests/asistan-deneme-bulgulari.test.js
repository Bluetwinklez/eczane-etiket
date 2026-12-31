// Bağımsız denemede bulunan hatalar: her sınama, düzeltmesi olmadan kırılır. Tarih 26 Aralık 2026'ya sabittir.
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

const ORTAM = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'ECZAM_AI_ANAHTAR_DOSYASI'];
const onceki = ORTAM.map((ad) => [ad, process.env[ad]]);
let sunucu, x, c, giden;
// Bekleyen kart sınırı kullanıcı başınadır; önceki sınamanın kartları kapatılmadan yenisine geçilmez.
let acik = [];

before(async () => {
  for (const ad of ORTAM) delete process.env[ad];
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'deneme-anahtari', ECZAM_AI_ANAHTAR_DOSYASI: join(tmpdir(), `eczam-deneme-bos-${process.pid}`) });
  app.locals.asistanIstemcisi = { beta: { messages: { toolRunner: async (params) => {
    giden.push(JSON.stringify(params.messages));
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Genel bilgi yanıtı.' }] };
  } } } };
  sunucu = await sunucuBaslat();
});
after(async () => {
  delete app.locals.asistanIstemcisi;
  for (const [ad, deger] of onceki) { if (deger === undefined) delete process.env[ad]; else process.env[ad] = deger; }
  await sunucu.kapat();
});
beforeEach(() => { giden = []; });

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
const [fiyat, alis, raf, kritik] = ['satis_fiyati', 'alis_fiyati', 'raf_konumu', 'kritik_stok'].map(alan);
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


// ---- A1: vazgeçme bekleyen kartı kapatır ----
hepsi('vazgeçme anlatan cümle kartı kapatır; kapanan kart onaylanamaz', ['yok boşver', 'yok vazgeçtim', 'gerek yok kalsın', 'tamam neyse iptal edelim', 'yok yok kalsın böyle', 'rafı değiştirmekten vazgeçtim', 'boş ver gerek kalmadı abi'], async (cumle) => {
  const ilk = await sor('A', 'parol 500 rafını a5 yap');
  assert.equal(ilk.onaylar.length, 1);
  const r = await sor('A', cumle);
  assert.equal(r.kartlarKapandi, true, r.yanit);
  assert.match(r.yanit, /Vazgeçildi/);
  assert.notEqual((await onayla('A', ilk)).status, 200);
});

// ---- A2: soyadı da dışarı çıkmaz ----
hepsi('yalnız soyadı yazılan kişi adıyla gönderilmez', ["Öztürk'ün kızına hangi vitamin uygun olur", 'şahinlerin oğlu için pişik kremi nasıl seçilir', 'arslan güneş kremi nasıl seçsin', 'çelik için güneş kremi nasıl seçilir', 'kaya için güneş kremi nasıl seçilir', 'Öztürke güneş kremi nasıl anlatılır'], async (cumle) => {
  for (const ad_soyad of ['Fatma Öztürk', 'Ali Şahin', 'Veli Arslan', 'Can Çelik']) ekle('musteriler', { ad_soyad });
  await sor('A', cumle);
  assert.doesNotMatch(giden.join(' ').toLocaleLowerCase('tr-TR'), /öztürk|şahin|arslan|çelik|kaya/);
});
hepsi('soyadıyla aynı olan sıradan söz sorudan silinmez', ['deniz ürünleri alerjisi nedir', 'uzun süre güneşte kalınca hangi krem seçilir'], async (cumle) => {
  for (const ad_soyad of ['Ela Deniz', 'Oya Uzun']) ekle('musteriler', { ad_soyad });
  await sor('A', cumle);
  if (giden.length) assert.match(giden.join(' '), /deniz ürünleri|uzun süre/);
});

// ---- A3: stok düzeltmesi geri alınınca partiler de eski hâline döner ----
const partiler = (id) => db.prepare('SELECT id, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1 AND miktar > 0 ORDER BY id').all(id).map((p) => ({ ...p }));
const partiEkle = (id, skt, miktar) => ekle('ilac_partileri', { ilac_id: id, sube_id: 1, skt, giris_miktari: miktar, miktar });
function partiliUrun() {
  const id = x.u.calpol;
  db.prepare('INSERT OR REPLACE INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 13)').run(id);
  partiEkle(id, '2027-03-01', 3);
  partiEkle(id, '2028-01-01', 10);
  return id;
}
hepsi('stok geri alma partileri aynen döndürür', [['calpolün stoğunu 20 yap sayım farkı', 20, 7], ['calpolün stoğunu 5 yap kırıldı', 5, -8], ['calpolün stoğunu 0 yap kayıp', 0, -13]], async ([cumle, ara, degisim]) => {
  const id = partiliUrun();
  const once = partiler(id);
  const r = await sor('A', cumle);
  assert.equal((await onayla('A', r)).status, 200, metni(r));
  assert.equal(stok(id), ara);
  assert.doesNotMatch(metni(r), /"parti":/);
  const g = await sor('A', 'son işlemi geri al');
  assert.equal(partiler(id).reduce((t, p) => t + p.miktar, 0), ara, 'onaydan önce değişmez');
  const o = await onayla('A', g);
  assert.equal(o.status, 200, metni(g) + JSON.stringify(o.data));
  assert.deepEqual(partiler(id), once);
  assert.equal(stok(id), 13);
  const h = db.prepare('SELECT tip, adet FROM stok_hareketleri WHERE ilac_id = ? ORDER BY id').all(id).map((s) => (s.tip === 'giris' ? s.adet : -s.adet));
  assert.deepEqual(h, [degisim, -degisim]);
});
hepsi('arada satış olduysa stok geri alınmaz, nedeni söylenir', ['geri alma kartından önce', 'geri alma kartı açıkken'], async (ne) => {
  const id = partiliUrun();
  await onayla('A', await sor('A', 'calpolün stoğunu 20 yap sayım farkı'));
  const sat = async () => assert.equal((await c.A.post('/api/satislar', { odeme_tipi: 'nakit', kalemler: [{ ilac_id: id, adet: 1 }] })).status, 201);
  let kart;
  if (ne.endsWith('açıkken')) { kart = await sor('A', 'son işlemi geri al'); assert.equal(kart.onaylar.length, 1); }
  await sat();
  const once = partiler(id);
  if (kart) assert.notEqual((await onayla('A', kart)).status, 200);
  const r = await sor('A', 'son işlemi geri al');
  assert.equal(r.onaylar, undefined);
  assert.match(r.yanit, /satış, giriş ya da başka bir stok hareketi/);
  assert.deepEqual(partiler(id), once);
  assert.equal(stok(id), 19);
});

// ---- A4: öteki şubenin adı geçen cümle kendi şubesine yazılmaz ve okunmaz ----
hepsi('başka şube adı geçen yazma ve okuma reddedilir', ['çarşının hedefini 95 bin yap', 'çarşı için 200 lira kargo gideri ekle', 'çarşının kasasını 500 lira ile kapat', "Çarşı'da parol 500 rafını a5 yap",
  'çarşıda parol 500 stoğunu 20 yap sayım farkı', 'çarşı bugün ne kadar sattı', "Çarşı'da parol 500 kaç tane var"], async (cumle) => { await degismez('A', cumle, /Yalnız kendi şubenizin/); }, { ikiSube: true });
test('şube adı ürün adıyla çakışırsa sorulur; kendi şubesinin adı engel değildir', async () => {
  await kur({ ikiSube: true });
  await kartli('A', 'merkezin hedefini 95 bin yap', [['2026-12', '95.000,00 TL']]);
  await kartli('A', 'çarşıdan poşet alınacak diye görev ekle', [[/çarşıdan poşet/i]]);
  ekle('ilaclar', { ad: 'Çarşı Balı 250 g', satis_fiyati: 50, alis_fiyati: 20, kritik_stok: 1 });
  await degismez('A', 'çarşının stoğunu 20 yap sayım farkı', /başka bir şubenizin adı/);
  await kartli('A', 'çarşı balının stoğunu 20 yap sayım farkı', [['Çarşı Balı', '0 → 20']]);
});

// ---- Okuma: dönem, kayıt ve yetki ----
const urunId = (ad) => db.prepare('SELECT id FROM ilaclar WHERE ad = ?').get(ad).id;
function satisEkle(gun, tutar, { urun = 'Calpol 120 mg', adet = 1, odeme_tipi = 'nakit', alis_fiyati = 50, musteri_id = null } = {}) {
  const id = ekle('satislar', { sube_id: 1, kullanici_id: 1, ara_toplam: tutar, toplam_tutar: tutar, odeme_tipi, tarih: `${gun} 09:00:00`, ...(musteri_id && { musteri_id }) });
  ekle('satis_kalemleri', { satis_id: id, ilac_id: urunId(urun), ilac_adi: urun, adet, birim_fiyat: tutar / adet, alis_fiyati, ara_toplam: tutar });
  ekle('stok_hareketleri', { ilac_id: urunId(urun), sube_id: 1, tip: 'cikis', adet, aciklama: `Satış #${id}`, tarih: `${gun} 09:00:00` });
  return id;
}
const giderEkle = (tarih, tutar, aciklama, kategori = 'fatura') => ekle('giderler', { sube_id: 1, kategori, aciklama, tutar, tarih });
const faturaEkle = (tedarikci_ad, fatura_no, tarih, toplam) => ekle('faturalar', { sube_id: 1, kullanici_id: 1, kaynak: 'elle', tedarikci_ad, fatura_no, tarih, toplam, durum: 'onaylandi', para_birimi: 'TRY', belge_tipi: 'alis', kdv_haric: toplam, kdv: 0 });
// [cümle, olmalı, olmamalı]: yanıtta beklenen değer vardır, komşu dönemin ya da kaydın değeri yoktur; kart açılmaz.
const okur = (veriEkle) => async ([cumle, var_, yok, rol = 'A']) => {
  veriEkle?.();
  const r = await degismez(rol, cumle);
  const ad = `${cumle}\n${metni(r).slice(0, 900)}`;
  for (const p of [var_].flat()) assert.ok(p instanceof RegExp ? p.test(metni(r)) : metni(r).includes(p), `${ad}\nbeklenen: ${p}`);
  for (const p of [yok ?? []].flat()) assert.ok(!(p instanceof RegExp ? p.test(metni(r)) : metni(r).includes(p)), `${ad}\nolmamalı: ${p}`);
  assert.equal(giden.length, 0, ad);
};
const YILLAR = () => {
  satisEkle('2025-12-26', 111.11); satisEkle('2025-12-10', 222.22); satisEkle('2026-12-04', 7); satisEkle('2026-12-05', 1000); satisEkle('2026-12-10', 200); satisEkle('2026-12-15', 30); satisEkle('2026-12-16', 333.33); satisEkle('2026-12-20', 4000); satisEkle('2026-12-21', 50000);
};
hepsi('yazılan tarihin tam karşılığı okunur', [
  ['geçen sene bugün cirosu', '111,11 TL', '333,33'],
  ['26 aralık 2025 cirosu', '111,11 TL', '333,33'],
  ['2025 cirosu', ['333,33 TL', '01.01.2025 – 31.12.2025']],
  ['16.12.2026 cirosu', ['333,33 TL', '16.12.2026']],
  ['geçen cuma cirosu', ['Satış tutarı: 1.340,00 TL', 'İade: 42,50 TL', 'Ciro: 1.297,50 TL', '25.12.2026']],
  ['yılbaşından beri ciro', '01.01.2026 – 26.12.2026'],
  ['5 aralık ile 15 aralık arası ciro', '1.230,00 TL'],
  ['5-15 aralık arası ciro', '1.230,00 TL'],
  ['5-15 aralık arası ne kadar sattık', '1.230,00 TL'],
  ['10 aralıktan 20 aralığa ciro', '4.563,33 TL'],
  ['04.12.2026 - 08.12.2026 arası ne kadar sattık', '1.007,00 TL']
], okur(YILLAR));
// On fiş 24,02 = 240,20; hepsi iade edildi: net 0,00, kâr 0,00. "Net" ürün adı sanılmaz, "-0,00" yazılmaz.
hepsi('net satış sorusu satışı, iadeyi ve neti birlikte gösterir', ['3 kasım net satış nedir', '3 kasım net cirosu ne kadar', '3 kasım 2026 net satışımız'].map((cumle) =>
  [cumle, [/Satış(?: sayısı)?: 10\b/, 'Satış tutarı: 240,20 TL', 'İade: 240,20 TL', 'Ciro: 0,00 TL'], '-0,00']), okur(() => {
  for (let i = 0; i < 10; i++) {
    const satis_id = satisEkle('2026-11-03', 24.02, { alis_fiyati: 18 });
    const kalem = db.prepare('SELECT * FROM satis_kalemleri WHERE satis_id = ?').get(satis_id);
    const iade_id = ekle('iadeler', { satis_id, sube_id: 1, kullanici_id: 1, toplam_tutar: 24.02, odeme_tipi: 'nakit', tarih: '2026-11-03 10:00:00' });
    ekle('iade_kalemleri', { iade_id, satis_kalem_id: kalem.id, ilac_id: kalem.ilac_id, ilac_adi: kalem.ilac_adi, adet: 1, tutar: 24.02, alis_fiyati: 18 });
  }
}));
hepsi('masraf da giderdir; dönemi ve adı süzülür', [
  ['ne kadar masraf yaptık', '17.350,40 TL', '777'],
  ['bu ay ne kadar masraf ettik', '17.350,40 TL', '777'],
  ['kirayı ödedik mi', '15.000,00 TL', '2.350,40'],
  ['elektriğe ne kadar ödedik', '2.350,40 TL', '15.000'],
  ['2025 giderleri', '777,00 TL', '17.350'],
  ['1-15 aralık giderler', 'Kayıt yok', '15.000']
], okur(() => giderEkle('2025-03-05', 777, 'Tadilat')));
hepsi('ürünün kârı, satışı ve fiyatı o ürününkidir', [
  ['calpolden dün ne kadar kâr ettik', '60,00 TL', '1.147'],
  ['dün kaç tane calpol sattık', 'Satılan: 2'],
  ['ventolini kaça satıyoruz', '100,00 TL'],
  ['dolorexin fiatı ne', '90,00 TL'],
  ['dün kaç para iş yaptık', ['Satış tutarı: 1.500,00 TL', 'İade: 42,50 TL', 'Ciro: 1.457,50 TL']],
  ['dünkü net satış nedir', ['Satış tutarı: 1.500,00 TL', 'İade: 42,50 TL', 'Ciro: 1.457,50 TL']],
  ['dün kaç liralık satış oldu', ['Satış tutarı: 1.500,00 TL', 'Ciro: 1.457,50 TL']],
  ['dün nakit ne kadar girmiş', '1.177,50 TL'],
  ['en pahalı ürün hangisi', ['Effaclar jel', '890,00 TL'], '610']
], okur(() => satisEkle('2026-12-25', 160, { adet: 2 })));
hepsi('nöbet, vardiya ve hedef yazılan döneme uyar', [
  ['bu hafta kimler çalışıyor', ['27.12.2026', '23.12.2026']],
  ['nöbet günleri', ['27.12.2026', '03.01.2027']],
  ['3 ocak nöbeti kimde', '03.01.2027', '27.12.2026'],
  ['ocak ayı nöbetleri', '03.01.2027', '27.12.2026'],
  ['3 ocak hedefi ne', ['01.2027', '95.000,00 TL'], '250.000'],
  ['ocak hedefi ne', '95.000,00 TL', '250.000'],
  ['bu ay hedefi ne', '250.000']
], okur(() => {
  ekle('nobetler', { sube_id: 1, tarih: '2027-01-03' });
  ekle('vardiyalar', { sube_id: 1, kullanici_id: 1, tarih: '2026-12-23', baslangic: '09:00', bitis: '18:00' });
  ekle('satis_hedefleri', { sube_id: 1, ay: '2027-01', hedef_tutar: 95000 });
}));
hepsi('fatura numarası ve son fatura doğru kayda gider', [
  ['brs55 faturası ne kadar', ['BRS55', '4.321,00 TL'], '3.150'],
  ['son gelen fatura kimden', ['BRS55', 'Barış Ecza'], 'SEL2026002'],
  ['barıştan en son ne aldık', 'BRS55', 'SEL2026002'],
  ['hedeften en son ne aldık', 'HDF', 'BRS55'],
  ['son gelen fatura olmayanfirma', /kayıtlı firma bulamadım/, 'BRS55'],
  ['tarihi geçmiş ürün var mı', 'Bepanthen krem', 'Majezik'],
  ['bu hafta vadesi gelen ödeme', '12.480,00 TL']
], okur(() => {
  ekle('tedarikciler', { firma_adi: 'Barış Ecza' });
  faturaEkle('Barış Ecza', 'BRS55', '2026-12-26', 4321);
  faturaEkle('Barış Ecza', 'BRS54', '2026-12-01', 9);
}));
hepsi('telefon biçiminden bağımsız bulunur; müşterinin aldıkları döneme göredir', [
  ['05321112233 kimin numarası', 'Ayşe Yılmaz'],
  ['0532 111 22 33 kimin numarası', 'Ayşe Yılmaz'],
  ['+90 532 111 22 33 kimin numarası', 'Ayşe Yılmaz'],
  ['0532-111-2233 kimin numarası', 'Ayşe Yılmaz'],
  ['05329998877 kimin numarası', 'kayıtlı müşteri yok', 'Ayşe'],
  ['mehmet demir geçen ay ne aldı', 'Calpol 120 mg', 'Majezik'],
  ['mehmet demir bu ay ne aldı', 'Majezik', 'Calpol 120 mg']
], okur(() => satisEkle('2026-11-10', 80, { musteri_id: x.m.mehmet })));
hepsi('ürüne ve kategorisine uyan kampanya görünür', [
  ['effaclarda kampanya var mı', ['Dermokozmetik', '10'], 'Bahar'],
  ['calpolde kampanya var mı', 'Bahar', 'Dermokozmetik'],
  ['ventolinde kampanya var mı', /açık kampanya yok/, 'Bahar']
], okur(() => ekle('kampanyalar', { ad: 'Bahar', tip: 'yuzde', hedef_tip: 'urun', hedef_deger: String(x.u.calpol), indirim_yuzdesi: 15, baslangic: '2026-12-20', bitis: '2027-01-10', aktif: 1 })));
hepsi('kasiyer yeni sorularda da gider, maliyet, kâr ve fatura göremez', ['kirayı ödedik mi', 'elektriğe ne kadar ödedik', 'ne kadar masraf yaptık', '2025 giderleri', 'calpolden dün ne kadar kâr ettik', 'son gelen fatura kimden', 'selçuktan en son ne aldık', 'sel2026002 faturası ne kadar', 'dolorex kaça geliyor', 'bu hafta vadesi gelen ödeme'], async (cumle) => {
  const r = await degismez('K', cumle, /yetkiniz yok|hesabınız göremez/);
  assert.doesNotMatch(metni(r), /15\.000|2\.350|17\.350|3\.150|SEL2026|12\.480|60,00/);
});

// ---- Yazma: emin olunmayan yerde kart açılmaz ----
hepsi('koşul ya da ihtimal varsa kart açılmaz', ['eğer calpol fiyatı azsa 90 yap', 'patron onaylarsa calpolün fiyatını 90 yap', 'calpolün fiyatını 90 yap patron onaylarsa', 'belki calpolün fiyatını 90 yaparız', 'mal gelince calpolün stoğunu 12 yap sayım farkı', 'calpol 80 liradan ucuzsa fiyatını 90 yap', 'ay sonu geldiğinde ayşe yılmazdan 60 lira tahsil et', 'kargo gelirse 250 lira kargo gideri ekle'], (cumle) => degismez('A', cumle, /koşul ya da ihtimal/));
hepsi('nezaket sözü koşul sayılmaz', ['mümkünse calpolün fiyatını 90 yap', 'calpolün fiyatını 90 yap eğer mümkünse', 'zahmet olmazsa calpolün fiyatını 90 yap'], (cumle) => kartli('A', cumle, [['Calpol', '80,00 TL → 90,00 TL']], [[() => fiyat(x.u.calpol), 90]]));
hepsi('aynı bilgiye iki ayrı değer yazılırsa sorulur', ['calpolün fiyatını 50 yap 60 yap', 'calpolün fiyatını 50 yap ve calpolün fiyatını 60 yap', 'calpolün rafını a1 yap ve calpolün rafını b2 yap', 'calpolün fiyatını 50 yap yok 60 yap'], (cumle) => degismez('A', cumle, /iki ayrı değer/));
hepsi('ay adı yazılan hedef gelecektir; hangi yıl olduğu belirsizse sorulur', ['ocak hedefini 95 bin yap', 'ocak ayı ciro hedefini 95000 yap'], (cumle) => kartli('A', cumle, [['2027-01', '95.000,00 TL']], [[() => db.prepare("SELECT group_concat(ay) d FROM satis_hedefleri WHERE hedef_tutar = 95000").get().d, '2027-01']]));
test('uzak aydaki hedefin yılı sorulur; bu ayın hedefi doğrudan hazırlanır', async () => {
  await kur();
  await degismez('A', 'kasım hedefini 80 bin yap', /Hangi yılın hedefi/);
  await kartli('A', 'bu ay hedefini 90 bin yap', [['2026-12', '90.000,00 TL']]);
});
hepsi('yarım bin 500, bir buçuk bin 1.500 liradır', [['yarım bin lira kira gideri ekle', '500,00 TL'], ['bir buçuk bin lira kira gideri ekle', '1.500,00 TL'], ['bin lira kira gideri ekle', '1.000,00 TL']], ([cumle, tutar]) => kartli('A', cumle, [[`Tutar: — → ${tutar}`]]));
hepsi('günü belli olmayan gider bugüne yazılmaz', ['geçen ay 500 lira elektrik gideri ekle', 'geçen hafta 250 lira kargo gideri ekle', 'önceki ay 500 lira su gideri gir'], async (cumle) => {
  const r = await degismez('A', cumle, /hangi güne yazılsın/);
  assert.equal(r.secenekler.length, 1);
});
hepsi('birimsiz değer sorulur, birimi yazılan fiyattır', [['ventolini 120ye çek', null], ['ventolini 120 liraya çek', 120], ['ventolini 120 tl yap', 120]], async ([cumle, deger]) => {
  if (deger) return kartli('A', cumle, [['Ventolin', '100,00 TL → 120,00 TL']], [[() => fiyat(x.u.ventolin), deger]]);
  const r = await degismez('A', cumle, /satış fiyatı mı, stok adedi mi/);
  assert.equal(r.secenekler.length, 2);
  assert.doesNotMatch(metni(r), /senet/i);
});
hepsi('yapılamayan iş açıkça söylenir', [['mehmet demire 100 lira veresiye yaz', /Veresiyeye borç yazmayı asistandan yapamam/], ['dermokozmetik kampanyasını bitir', /Kampanyalar ekranından/], ['nöbet ekle', /Nöbetin gününü de yazın/], ['yeni ürün ekle', /İlaçlar ekranında/]], ([cumle, desen]) => degismez('A', cumle, desen));
test('borcunun tamamını ödeyen müşteriye borcu kadar tahsilat kartı açılır; borcu yoksa açılmaz', async () => {
  await kur();
  await kartli('A', 'mehmet demir borcunun tamamını ödedi', [['518,75 TL']], [[() => db.prepare("SELECT ROUND(SUM(CASE WHEN tip = 'borc' THEN tutar ELSE -tutar END), 2) d FROM cari_hareketler WHERE musteri_id = ?").get(x.m.mehmet).d, 0]]);
  await degismez('A', 'ayşe yılmaz borcunun tamamını ödedi', /açık borç görünmüyor/);
});
test('başka üründe kayıtlı barkod için kart açılmaz; boş barkod için açılır', async () => {
  await kur();
  await degismez('A', 'dolorexin barkodunu 8690000000777 yap', /Calpol 120 mg ürününde kayıtlı/);
  await kartli('A', 'dolorexin barkodunu 8690000000784 yap', [['Dolorex', '8690000000784']]);
});
test('eksik adlı müşteri önerisi düzgün cümledir; yeni numara telefonu değiştirir', async () => {
  await kur();
  const r = await degismez('A', 'gül 40 lira verdi borcundan düş');
  assert.deepEqual(r.secenekler.map((s) => s.soru), ['Gül Kaya 40 lira verdi borcundan düş']);
  await kartli('A', 'mehmet demirin yeni numarası 0542 111 22 33', [['Mehmet Demir', '0542 111 22 33']]);
});

// ---- Yazma: sıradan söyleniş ----
const STOKLU = () => { for (const ad of ['Calpol 120 mg', 'Ventolin inhaler', 'Dolorex 50 mg']) { ekle('ilac_stok', { ilac_id: urunId(ad), sube_id: 1, stok: 10 }); ekle('ilac_partileri', { ilac_id: urunId(ad), sube_id: 1, giris_miktari: 10, miktar: 10 }); } };
hepsi('sıradan söyleniş doğru kartı açar', [
  ['dolorexten iki kutu kırıldı', [['Dolorex', 'Stok: 10 → 8', 'Kırıldı']], () => stok(x.u.dolorex), 8],
  ['sayımda ventolin 9 çıktı', [['Ventolin', 'Stok: 10 → 9', 'Sayım farkı']], () => stok(x.u.ventolin), 9],
  ['fiyatı 95 olsun dolorexin', [['Dolorex', '90,00 TL → 95,00 TL']], () => fiyat(x.u.dolorex), 95],
  ['dolorexin fiatını 95 yap', [['Dolorex', '90,00 TL → 95,00 TL']], () => fiyat(x.u.dolorex), 95],
  ['kritik stoğu 15 yap calpol', [['Calpol', 'Kritik stok: 1 → 15']], () => kritik(x.u.calpol), 15],
  ['selçuka 2.500 tl havale yaptık işle', [['Selçuk Ecza Deposu', '2.500,00 TL', 'Havale']]],
  ['kasada 560 var kapatalım', [['Sayılan nakit: — → 560,00 TL']]],
  ['Murat Kaya diye müşteri kaydet', [['Murat Kaya']]],
  ['çarşıdan malzeme al diye görev ekle', [['Çarşıdan malzeme al']]],
  ['calpolün fiyatını 90 stoğunu 12 yap sayım farkı', [['Calpol', '80,00 TL → 90,00 TL'], ['Calpol', 'Stok: 10 → 12', 'Sayım farkı']], () => [fiyat(x.u.calpol), stok(x.u.calpol)], [90, 12]],
  ['calpolün alış fiyatını 55 yap rafını c3 yap', [['Calpol', '55,00 TL'], ['Calpol', 'C3']], () => [alis(x.u.calpol), raf(x.u.calpol)], [55, 'C3']]
], ([cumle, kart, oku, deger]) => { STOKLU(); return kartli('A', cumle, kart, oku && [[oku, deger]]); });
test('fiyatla birlikte istenen stoğun nedeni yazılmamışsa kartın yanında sorulur', async () => {
  await kur();
  STOKLU();
  const r = await kartli('A', 'calpolün fiyatını 90 stoğunu 12 yap', [['80,00 TL → 90,00 TL']]);
  assert.match(r.redler.join(' '), /10 → 12\. Nedenini de yazın/);
});
test('"5 tane ekle": stoğa mı siparişe mi olduğu sorulur; kasiyere kapalıdır', async () => {
  await kur();
  const r = await degismez('A', 'calpole 5 tane ekle', /nereye eklensin/);
  assert.equal(r.secenekler.length, 2);
  for (const cumle of ['calpole 5 tane ekle', 'ventolini 120ye çek', 'sayımda ventolin 9 çıktı', 'geçen ay 500 lira elektrik gideri ekle', 'ocak hedefini 95 bin yap']) await degismez('K', cumle, /yetkiniz yok/);
});
hepsi('satış iptalinde sıradan neden kabul edilir, kişiyi anlatan neden edilmez', [['müşteri vazgeçti', true], ['müşteri ürünü beğenmedi', true], ['Mehmet Demir vazgeçti', false], ['müşteri 12345678901 vazgeçti', false], ['müşteri 0532 111 22 33 vazgeçti', false]], async ([neden, olur]) => {
  const cumle = `${x.s.s1} numaralı satışı iptal et ${neden}`;
  if (olur) return kartli('A', cumle, [[`Neden: — → ${neden}`]]);
  await degismez('A', cumle);
});
