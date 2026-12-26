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
