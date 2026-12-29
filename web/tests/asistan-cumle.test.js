// Asistanın cümle anlaması: olumsuz cümle, birden çok istek, göreli fiyat, satış numarası, yazıyla sayı ve takip soruları.
// Her değişiklik kartının kaydı, eski ve yeni değeri; onaydan sonra da veritabanındaki değer tek tek denetlenir.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { sinavKur, ekle, GUN, oglen } = require('./asistanSinavi');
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
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'deneme-anahtari', ECZAM_AI_ANAHTAR_DOSYASI: join(tmpdir(), `eczam-cumle-bos-${process.pid}`) });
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

// Onay rotaları kullanıcı başına dakikada 30 istek alır: her sınama saati bir dakikadan fazla ileridedir.
// Kaymanın toplamı 3 saati geçer: akşam çalışınca gece yarısını aşıp "bugün"ü değiştirmesin diye 4 saat geriden başlar.
const gercekSaat = Date.now;
const turkiyeSaati = new Date(gercekSaat() + 3 * 3_600_000).getUTCHours();
let kayma = 0, toplamKayma = turkiyeSaati >= 20 ? -4 * 3_600_000 : 0;
Date.now = () => gercekSaat() + kayma;
after(() => { Date.now = gercekSaat; });

async function kur({ oto = false, serbest = true } = {}) {
  kayma = toplamKayma += 61_000;
  for (const [istemci, kimlik] of acik) { app.locals.apiSinirlayici.sifirla(); await istemci.onay('/api/asistan/vazgec', { onayKimligi: kimlik }); }
  kayma = 0;
  acik = [];
  app.locals.apiSinirlayici.sifirla();
  x = sinavKur({ ikiSube: false });
  // Adı "Parol" ile başlayan ikinci ürün: "parol 500" yazılınca hangi ürün olduğu bellidir, yalnız "parol" yazılınca değildir.
  x.u.plus = ekle('ilaclar', { ad: 'Parol Plus 250 mg', kritik_stok: 1, satis_fiyati: 55, alis_fiyati: 40 });
  kilitAyarla(GUN.oncekiAySonu);
  c = {};
  for (const [k, rol] of [['K', 'kasiyer'], ['E', 'eczaci'], ['A', 'admin']]) c[k] = await girisliIstemci(sunucu.base, rol);
  const admin = db.prepare("SELECT * FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  izinler.izinleriYaz(1, izinler.izinleriOku(1).surum, { admin: [], eczaci: [], kasiyer: [] });
  izinler.serbestSohbetYaz(1, serbest, admin);
  izinler.kucukDuzeltmeYaz(1, oto, admin);
  kayma = toplamKayma;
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

// ---- Olumsuz cümle ----
const OLUMSUZ = ['parolun fiyatini 45 yapma', 'sakın arvelesin fiyatını 100 yapma', 'parol 500 fiyati 45 olmasin', 'majeziğin rafını e5 yapma', 'sakin majezigin rafini d4 yapma',
  'majeziğin rafını değiştirme', 'majeziğin rafını c2 yapmayın lütfen', 'majezik rafı c2 yapılmasın', 'majeziğin rafını c2 yapmanı istemiyorum', 'majeziğin rafını c2 yapmaya gerek yok',
  'majeziğin kritik stoğunu 10 yapma', 'majezik kritik stoğu 10 olmasın', 'majeziğin rafını c2 yap demedim, yapma', 'parol 500 stoğunu 20 yapma sayım farkı', 'parolden 5 tane düşme kırıldı',
  'majezik fiyatını yüzde 10 artırma', 'majeziğe 5 lira zam yapma', 'bütün ürünlere %10 zam yapmayalım', 'sel2026002 yi onaylama', 'sel2026002 faturasını onaylamayın', 'soğuk zincir görevini silme',
  'soğuk zincir görevini tamamlama', 'mehmet demire 100 lira tahsilat girme', 'bugün 250 lira kargo gideri yazma', 'selçuğa 1000 lira nakit ödeme yapma', 'kasayı kapatma sayılan 585', 'bu ay hedefi 300.000 yapmayın',
  'dermokozmetik kampanyasını %15 yapma', 'yarınki nöbeti pazara alma', 'sel2026001 faturasının vadesini 15 ocağa almayın', 'majeziğin fiyatı 118,75 kalsın', 'siparişten majeziği çıkarma', 'majeziğin adını deneme yapma',
  'majeziğin rafını c2 yapmıyoruz', 'majeziğin rafını c2 yapmayacağız', 'majeziğin rafını c2 yapma parolün rafını a5 yap'];
hepsi('olumsuz cümle hiçbir kaydı değiştirmez ve bunu söyler', OLUMSUZ, async (cumle) => {
  await degismez('E', cumle, /değiştirmedim/);
  assert.equal(giden.length, 0, cumle);
});
hepsi('olumsuz cümle "sormadan yap" açıkken de uygulanmaz', ['majeziğin rafını e5 yapma', 'sakın majeziğin rafını d4 yap', 'majeziğin rafını c2 yapmasın', 'majezik kritik stoğu 10 olmasın', 'soğuk zincir görevini tamamlama', 'yarınki nöbeti pazara alma'], async (cumle) => {
  await degismez('E', cumle, /değiştirmedim/);
}, { oto: true });
test('olumsuz cümle: satış iptali', async () => {
  await kur();
  for (const s of [`${x.s.s1} numaralı satışı iptal etme`, `${x.s.s1} nolu satışı iptal etmeyin`, `#${x.s.s1} satışı iptal edilmesin`]) await degismez('E', s, /değiştirmedim/);
});
test('eylem adı, ürün adı ve serbest metin olumsuz sayılmaz', async () => {
  await kur();
  ekle('ilaclar', { ad: 'Pastil Yutma 20 tb', satis_fiyati: 80 });
  const doku = ekle('ilaclar', { ad: 'Çatlak Giderme Kremi', satis_fiyati: 90 });
  for (const s of ['silme işlemi nasıl yapılır', 'fiyat değiştirme nasıl yapılır', 'satış iptal etme nasıl yapılır']) assert.doesNotMatch((await degismez('E', s)).yanit, /değiştirmedim/, s);
  await kartli('E', 'çatlak giderme kreminin fiyatını 95 yap', [['Çatlak Giderme', 'Satış fiyatı: 90,00 TL → 95,00 TL']], [[() => fiyat(doku), 95]]);
  await kartli('E', 'görev ekle: depo dolabını açık bırakma', [['depo dolabını açık bırakma']].map(([p]) => [new RegExp(p, 'i')]));
});

// ---- İki istek, iki ürün ----
test('fiilsiz iki değişiklik iki ayrı karttır', async () => {
  for (const [cumle, k, sonra] of [
    ['majezik rafi f1 parol 500 rafi a5 olsun', [['Majezik 100 mg', 'Raf yeri: B-1 → F1'], ['Parol 500 mg', 'Raf yeri: A-3 → A5']], () => [[() => raf(x.u.majezik), 'F1'], [() => raf(x.u.parol), 'A5']]],
    ['majezik fiyatı 120 arveles fiyatı 99 yap', [['Majezik', '118,75 TL → 120,00 TL'], ['Arveles', '96,00 TL → 99,00 TL']], () => [[() => fiyat(x.u.majezik), 120], [() => fiyat(x.u.arveles), 99]]],
    ['majeziğin rafı c2, fiyatı 120 olsun', [['Majezik', 'Raf yeri: B-1 → C2'], ['Majezik', '118,75 TL → 120,00 TL']], () => [[() => raf(x.u.majezik), 'C2'], [() => fiyat(x.u.majezik), 120]]],
    ['majeziğin rafını c2 yap, arvelesin fiyatını 99 yap', [['Majezik', 'B-1 → C2'], ['Arveles', '96,00 TL → 99,00 TL']], () => [[() => raf(x.u.majezik), 'C2'], [() => fiyat(x.u.arveles), 99]]],
    ['vitamin c nin rafini v1 yap ve kritik stogunu 9 yap', [['Vitamin C', 'V1'], ['Vitamin C', '1 → 9']], () => [[() => raf(x.u.vitamin), 'V1'], [() => kritik(x.u.vitamin), 9]]],
  ]) { await kur(); await kartli('E', cumle, k, sonra()); }
});
test('tek değerin hangi ürüne ait olduğu belli değilse sorulur', async () => {
  await kur({ oto: true });
  for (const s of ['majezik ve arveles rafını c2 yap', 'majezik arveles fiyatını 45 yap', 'majezik ile bepanthen kritik stoğunu 5 yap', 'majezik 3 arveles kritik stoğunu 5 yap']) await degismez('E', s, /ayrı|hangi/i);
});
test('"sormadan yap" açıkken anlaşılmayan söz kalırsa kart gösterilir; cümle tamsa yapılır', async () => {
  for (const s of ['majeziğin rafını c2 yap ama önce doktora sor', 'dünkü teslimattaki majeziğin rafını c2 yap', 'ahmete sorduktan sonra majeziğin rafını c2 yap']) {
    await kur({ oto: true });
    const r = await sor('E', s);
    assert.equal(r.tamamlananlar, undefined, `${s}\n${metni(r)}`);
    assert.equal(raf(x.u.majezik), 'B-1', s);
  }
  await kur({ oto: true });
  assert.equal((await sor('E', 'lütfen majeziğin rafını c2 yap')).tamamlananlar?.length, 1);
  assert.equal(raf(x.u.majezik), 'C2');
});

// ---- Göreli fiyat ----
const M = 'Satış fiyatı: 118,75 TL → ';
hepsi('zam ve indirim eski fiyattan hesaplanır, kuruşa yuvarlanır', [
  ['majezik fiyatini yuzde 10 artir', 'majezik', '130,63', 130.63], ['majeziğe yüzde 10 zam yap', 'majezik', '130,63', 130.63], ['majezik fiyatını %10 artır', 'majezik', '130,63', 130.63],
  ['majeziğin fiyatını yüzde on düşür', 'majezik', '106,88', 106.88], ['majeziğe %10 indirim yap', 'majezik', '106,88', 106.88], ['majezige 5 lira zam yap', 'majezik', '123,75', 123.75],
  ['majezik 10 lira artsın', 'majezik', '128,75', 128.75], ['majezik fiyatina 10 ekle', 'majezik', '128,75', 128.75], ['majeziğin fiyatından 10 lira düş', 'majezik', '108,75', 108.75],
  ['majeziğin fiyatını beş lira indir', 'majezik', '113,75', 113.75], ['majeziğe 5 liralık zam yap', 'majezik', '123,75', 123.75], ['parol 500 fiyatini 5 lira indir', 'parol', '37,50', 37.5],
  ['parol 500 mg fiyatını 2,5 tl artır', 'parol', '45,00', 45],
], async ([cumle, urun, yeni, deger]) => {
  await kartli('E', cumle, [[urun === 'parol' ? 'Parol 500 mg' : 'Majezik 100 mg', `${urun === 'parol' ? 'Satış fiyatı: 42,50 TL → ' : M}${yeni} TL`]], [[() => fiyat(x.u[urun]), deger]]);
});
test('hedef fiyat yazılmışsa göreli sayılmaz; belirsizse iki seçenek sorulur', async () => {
  await kur();
  await kartli('E', 'majezik fiyatini 110 liraya indir', [['Majezik', `${M}110,00 TL`]], [[() => fiyat(x.u.majezik), 110]]);
  await kartli('E', 'majezik fiyatını 100e düşür', [['Majezik', 'Satış fiyatı: 110,00 TL → 100,00 TL']], [[() => fiyat(x.u.majezik), 100]]);
  await kartli('E', 'majeziğin alış fiyatını 5 lira artır', [['Majezik', 'Alış fiyatı: 80,00 TL → 85,00 TL']], [[() => alis(x.u.majezik), 85]]);
  const r = await degismez('E', 'majeziğin fiyatını 5 indir', /95,00.*5,00/);
  assert.equal(r.secenekler?.length, 2);
  for (const [i, son] of [[0, '95,00'], [1, '5,00']]) assert.match(kartlar(await sor('E', r.secenekler[i].soru))[0], new RegExp(`Majezik.*100,00 TL → ${son} TL`));
  await degismez('E', 'parol 500 fiyatını 50 lira indir', /düşü|indir/i);
  await degismez('E', 'dermokozmetik ürünlerine yüzde 5 zam yap');
  await degismez('E', 'bütün parol fiyatlarına yüzde 10 zam yap');
});

// Firma borcu yalnız yöneticiye açıktır.
hepsi('firma borcu adıyla ve tutarıyla yazılır; yalnız firma adı yazılan takip aynı soruyu sorar', [
  ['hedef eczaya ne kadar borcluyuz', /Hedef Ecza.*8\.200,00/], ['hedefe borcumuz ne kadar', /Hedef Ecza.*8\.200,00/], ['selcuga borcumuz ne kadar >> hedefe', /Hedef Ecza.*8\.200,00/], ['selçuğa borcumuz ne kadar >> peki nevzata', /Nevzat/],
], async ([cumle, desen]) => { await degismez('A', cumle, desen); assert.equal(giden.length, 0, cumle); });

test('raf, ucuzlatma ve pahalanma günlük dille; sipariş sorusu değişiklik sayılmaz', async () => {
  await kur();
  await kartli('E', 'majeziği b5 rafına koy', [['Majezik', 'Raf yeri: B-1 → B5']], [[() => raf(x.u.majezik), 'B5']]);
  await kartli('E', 'majeziği 5,5 lira ucuzlat', [['Majezik', `${M}113,25 TL`]], [[() => fiyat(x.u.majezik), 113.25]]);
  await kartli('E', 'arveles 4 lira pahalansın', [['Arveles', '96,00 TL → 100,00 TL']], [[() => fiyat(x.u.arveles), 100]]);
  await kartli('E', 'arveles stoğunu 5 yap sayım farkı >> pardon 6', [['Arveles', 'Stok: 0 → 6']], [[() => stok(x.u.arveles), 6]]);
  await degismez('E', 'hedefe en son ne sipariş vermiştik', /Arveles/);
  await degismez('E', 'satış 1 iptal et', /hangi satış/i);
  await degismez('E', 'parol 5 stoğunu 12 yap sayım farkı');
  await degismez('E', 'parol 50 fiyatı 45 olsun');
  await degismez('E', '12500 parol 500 hedefe sipariş et');
  assert.equal(giden.length, 0);
});

// ---- Satış iptali ----
test('satış numarası yalnız öyle söylenince alınır', async () => {
  for (const s of ['{} numaralı satışı iptal et', '{} nolu satışı iptal et', '#{} satışı iptal et', 'satış no {} iptal et']) {
    await kur();
    await kartli('E', s.replace('{}', x.s.s1), [[`Satış #${x.s.s1}`, '85,00', 'Parol 500 mg +2']], [[() => db.prepare('SELECT iptal_tarihi IS NOT NULL i FROM satislar WHERE id = ?').get(x.s.s1).i, 1], [() => db.prepare('SELECT COUNT(*) n FROM satislar WHERE iptal_tarihi IS NOT NULL').get().n, 2]]);
  }
});
test('tutar, saat ya da ürünle söylenen satış bugünküler arasından seçtirilir', async () => {
  await kur();
  const { sqlSaatFarki } = require('../server/zaman');
  const { saat } = db.prepare(`SELECT CAST(strftime('%H', tarih, '${sqlSaatFarki()}') AS INTEGER) saat FROM satislar WHERE id = ?`).get(x.s.s1);
  for (const [s, uyan] of [['bugünkü 210 liralık satışı iptal et', [x.s.s2]], ['210 tl lik satisi iptal et', [x.s.s2]], ['iki yüz on liralık satışı iptal et', [x.s.s2]], [`saat ${saat} teki 2 parol satışını iptal et`, [x.s.s1]], ['bugün yapılan parol satışını iptal et', [x.s.s1]], ['majezik satışını iptal et', [x.s.s3]]]) {
    const r = await degismez('E', s, /hangi satış/i);
    assert.deepEqual(r.secenekler?.map((o) => o.soru), uyan.map((id) => `${id} numaralı satışı iptal et`), `${s}\n${metni(r)}`);
  }
  for (const s of ['bugunku 96 liralik satisi iptal et', '2 numara satışı değil sonuncuyu iptal et', 'satışı iptal et', `${x.s.s1} ve ${x.s.s2} numaralı satışları iptal et`]) await degismez('E', s);
  const r = await degismez('E', 'satışı iptal et', /hangi satış/i);
  assert.deepEqual(r.secenekler.map((o) => Number(/\d+/.exec(o.soru)[0])).sort((a, b) => a - b), [x.s.s1, x.s.s2, x.s.s3], 'yalnız bugünkü satışlar sunulur');
});

// ---- Olağan dışı değer ----
hepsi('eskisinden çok uzak değer kartta uyarılır', [
  ['sel2026001 toplamı 124800 olsun', ['SEL2026001'], /12\.480,00.*124\.800,00/], ['sel2026001 toplamını 1.248 yap', ['SEL2026001'], /12\.480,00.*1\.248,00/],
  ['majezik stoğunu 300 yap sayım farkı', ['3 → 300'], /3.*300/], ['parol 500 stoğunu 0 yap kayıp', ['14 → 0'], /14.*0/], ['parol 500 stoğuna 1000 ekle sayım farkı', ['14 → 1014'], /14.*1\.?014/],
  ['majezik kritik stoğu 600 olsun', ['6 → 600'], /6.*600/], ['bu ay hedefi 2.500.000 yap', ['250.000,00 TL → 2.500.000,00 TL'], /250\.000,00/], ['selçuğa 124.800 lira havale ödeme gir', ['124.800,00'], /fazla/],
  ['kasayı kapat sayılan 5850', ['5.850,00'], /585,00.*5\.850,00/], ['parol 500 fiyatı 4250 olsun', ['42,50 TL → 4.250,00 TL'], /42,50.*4\.250,00/],
], async ([cumle, parca, uyari]) => { await kartli('E', cumle, [parca], null, { uyari }); });
hepsi('olağan değişiklikte olağan dışı uyarısı çıkmaz', ['sel2026001 toplamı 12500 olsun', 'parol 500 stoğunu 12 yap sayım farkı', 'majezik kritik stoğu 8 olsun', 'majezik fiyatını 120 yap', 'bu ay hedefi 300.000 yap'], async (cumle) => {
  const r = await sor('E', cumle);
  assert.equal(r.onaylar?.length, 1, metni(r));
  assert.doesNotMatch(JSON.stringify(r.onaylar), /Olağan dışı/);
});

// ---- Okuma ----
hepsi('görev ve verilmiş sipariş soruları', [
  ['bugun bana ne is var', /Soğuk zincir/], ['bugün ne işim var', /Soğuk zincir/], ['yapılacak ne iş var', /Soğuk zincir|Bekleyen/],
  ['selcuga ne siparis verdik', /Selçuk.*Parol 500 mg.*20.*Majezik 100 mg.*10/], ['selçuk deposuna verdiğimiz sipariş', /Selçuk.*Parol 500 mg.*20/], ['hedefe hangi siparişi vermiştik', /Hedef Ecza.*Arveles 25 mg.*5/],
], async ([cumle, desen]) => { const r = await degismez('E', cumle, desen); assert.doesNotMatch(metni(r), /Hangi ürün|Banat/); assert.equal(giden.length, 0); });
hepsi('para soruları kayıttaki tutarı verir', [
  ['bu ay giderler', /17\.350,40/], ['bu ayki giderlerimiz', /17\.350,40/], ['kasada ne kadar var', /585,00/], ['kasa durumu', /585,00/], ['kasada şu an kaç para var', /585,00/],
  ['kimlerin borcu var', /Mehmet Demir.*518,75/], ['bin iki yüz liralık fatura hangisi', /bulunamadı/],
  ['on iki bin dört yüz seksen liralık fatura hangisi', /SEL2026001/], ['dün ne kadar ciro yaptık', /1\.340,00 TL/], ['hdf778 in vadesi ne zaman', /HDF778/], ['bugün nakit ne kadar girdi', /85,00/],
  ['parol 500 fiyati 45 mi', /42,50/], ['augmentin reçeteli mi', /Augmentin 1000: ürün kartında reçete(?:li|siz) olarak kayıtlı/], ['biten ürünler hangileri', /Arveles/], ['kritik stoğun altındakiler', /Majezik/],
], async ([cumle, desen]) => { await degismez('E', cumle, desen); assert.equal(giden.length, 0, cumle); });
hepsi('takip sorusu öncekinin konusunu taşır', [
  ['parol 500 kac para >> stogu', /14 adet/], ['majezik stoğu >> fiyatı', /118,75/], ['dun kac satis yaptik >> nakit olanlar', /Dün.*1\.017,50/], ['dun kac satis yaptik >> nakit olanlar >> yok kartli olanlar', /Dün.*322,50/],
  ['bu ay giderler >> gecen ay', new RegExp(GUN.oncekiAySonu.slice(0, 7))],
], async ([cumle, desen]) => { await degismez('E', cumle, desen); assert.equal(giden.length, 0, cumle); });

// ---- Değişiklik cümleleri: sayılar, düzeltme, ürün seçimi ----
hepsi('yazıyla ve farklı biçimde yazılan sayı doğru okunur', [
  ['effaclarin fiyatini bin iki yuz elli yap', 'effaclar', '890,00 TL → 1.250,00 TL', 1250], ['effaclar fiyatını sekiz yüz doksan beş buçuk yap', 'effaclar', '895,50', 895.5], ['effaclar fiyatı 1.250,75 tl olsun', 'effaclar', '1.250,75', 1250.75],
  ['effaclar fiyatını 1250.50 yap', 'effaclar', '1.250,50', 1250.5], ['majezik fiyatını yüz yirmi liraya çek', 'majezik', '120,00', 120], ['majezik fiyatını 119 lira 50 kuruş yap', 'majezik', '119,50', 119.5],
  ['parol 500 un fiyatini 425 yap', 'parol', '42,50 TL → 425,00 TL', 425], ['parol fiyat 45', null], ['parol 500 fiyat 45 yap', 'parol', '42,50 TL → 45,00 TL', 45], ['majezik fiyatı 118,75 değil 120 olsun', 'majezik', '120,00', 120],
  ['parol 500 un fiyati ne >> bunu 45 yap', 'parol', '45,00', 45], ['majezik fiyatını 54 yap >> yok 45 olacaktı', 'majezik', '118,75 TL → 45,00 TL', 45], ['majezik fiyatını 54 yap >> pardon 56', 'majezik', '56,00', 56],
], async ([cumle, urun, k, deger]) => {
  if (!urun) { const r = await degismez('E', cumle); assert.match(metni(r), /Parol 500 mg.*Parol Plus/); return; }
  await kartli('E', cumle, [[k]], [[() => fiyat(x.u[urun]), deger]]);
});
test('fiyat dışındaki değişiklikler: kart ve veritabanı', async () => {
  const son = (tablo, alanlar) => () => ({ ...db.prepare(`SELECT ${alanlar} FROM ${tablo} ORDER BY id DESC LIMIT 1`).get() });
  for (const [cumle, k, sonra] of [
    ['hedefe 8200 lira havale ödeme gir', [['Hedef Ecza', 'Borç: 8.200,00 TL → 0,00 TL']], () => [[son('tedarikci_hareketleri', 'tip, tutar, tedarikci_id'), { tip: 'odeme', tutar: 8200, tedarikci_id: x.t.hedef }]]],
    ['hedefe 82000 havale odeme gir', [['Hedef Ecza', '82.000,00']]],
    ['selcuga 500 nakit odeme yaptim', [['Selçuk', '500,00', 'Nakit']], () => [[son('tedarikci_hareketleri', 'tip, tutar, tedarikci_id'), { tip: 'odeme', tutar: 500, tedarikci_id: x.t.selcuk }]]],
    ['selcuk ecza deposuna 12.480 havale yaptim', [['Selçuk', '12.480,00 TL → 0,00 TL', 'Havale']]],
    ['mehmet demirden 100 lira aldim', [['Mehmet Demir', '518,75 TL → 418,75 TL']], () => [[son('cari_hareketler', 'tip, tutar, musteri_id'), { tip: 'tahsilat', tutar: 100, musteri_id: x.m.mehmet }]]],
    ['gider ekle 1.250 temizlik', [[/1\.250,00/, /[Tt]emizlik/]], () => [[son('giderler', 'tutar, aciklama'), { tutar: 1250, aciklama: 'Temizlik' }]]],
    ['dun 1250,50 elektrik odedim', [['1.250,50', /[Ee]lektrik/]], () => [[son('giderler', 'tutar, tarih, kategori'), { tutar: 1250.5, tarih: GUN.dun, kategori: 'fatura' }]]],
    ['kira 15000 odedim gider yaz', [['15.000,00', 'Kira']], () => [[son('giderler', 'tutar, kategori'), { tutar: 15000, kategori: 'kira' }]]],
    ['yarina vitrin temizligi gorevi ekle', [[/[Vv]itrin temizligi/]], () => [[() => db.prepare("SELECT COUNT(*) n FROM gorevler WHERE baslik LIKE '%itrin temizligi%'").get().n, 1]]],
    ['parol 500 stoguna 10 ekle sayım farkı', [['Parol 500 mg', 'Stok: 14 → 24']], () => [[() => stok(x.u.parol), 24]]],
    ['majezik 3 değil 5 tane var sayım farkı', [['Majezik', 'Stok: 3 → 5']], () => [[() => stok(x.u.majezik), 5]]],
    ['bepanthen stogunu sifirla kayıp', [['Bepanthen', 'Stok: 1 → 0']], () => [[() => stok(x.u.bepanthen), 0]]],
    [`${GUN.nobet.slice(8)} ${['ocak', 'şubat', 'mart', 'nisan', 'mayıs', 'haziran', 'temmuz', 'ağustos', 'eylül', 'ekim', 'kasım', 'aralık'][Number(GUN.nobet.slice(5, 7)) - 1]} nöbetini ${GUN.ekle(3, GUN.bugun).split('-').reverse().join('.')} gününe taşı`, [[GUN.ekle(3).split('-').reverse().join('.')]], () => [[() => db.prepare('SELECT tarih FROM nobetler WHERE sube_id = 1').all().map((n) => n.tarih), [GUN.ekle(3)]]]],
  ]) { await kur(); await kartli('E', cumle, k, sonra?.()); }
});
test('ürün adı kısmen yazılınca eksik olan sorulur, stok değişikliğinde neden istenir', async () => {
  await kur();
  assert.match(metni(await degismez('E', 'parolun fiyatini 45 yap', /Hangi ürün/)), /Parol 500 mg.*Parol Plus/);
  for (const s of ['parol 500 stoguna 1000 ekle', 'majezik 3 degil 5 tane var', 'bepanthen stogunu sifirla']) await degismez('E', s, /→.*Neden/);
});
test('yeni değişiklik cümlesi eski bekleyen kartları kapatır, 20 kart sınırına takılmaz', async () => {
  await kur();
  const ilk = await sor('E', 'majeziğin rafını c1 yap');
  let r;
  for (let i = 2; i <= 24; i++) {
    r = await sor('E', `majeziğin rafını c${i} yap`);
    assert.equal(r.onaylar?.length, 1, `${i}: ${metni(r)}`);
  }
  assert.equal((await onayla('E', ilk)).status, 404, 'eski kart artık onaylanamaz');
  assert.equal(raf(x.u.majezik), 'B-1');
  assert.equal((await onayla('E', r)).status, 200);
  assert.equal(raf(x.u.majezik), 'C24');
  await sor('E', 'majeziğin rafını d1 yap');
  const kart = await sor('E', 'majeziğin rafını d2 yap');
  await sor('E', 'majezik kaç tane var');
  assert.equal((await onayla('E', kart)).status, 200, 'araya giren soru kartı kapatmaz');
});
test('borçtan fazla tahsilatın nedeni kuruşlu ve Türkçe biçimde yazılır', async () => {
  await kur();
  await degismez('E', 'mehmet demirden 100000 lira tahsilat gir', /518,75 TL/);
});
test('dünkü bir satış bugünkü gibi sunulmaz', async () => {
  await kur();
  const eski = ekle('satislar', { sube_id: 1, kullanici_id: x.kullanici.kasiyer, ara_toplam: 777, toplam_tutar: 777, odeme_tipi: 'nakit', tarih: oglen(GUN.dun) });
  assert.doesNotMatch(metni(await degismez('E', '777 liralık satışı iptal et')), new RegExp(`"${eski} numaralı`));
});

// ---- Kampanya, toplu fiyat, kasa kapanışı, hedef, tedarikçi telefonu, yeni müşteri ----
const kampanya = () => db.prepare('SELECT indirim_yuzdesi d FROM kampanyalar WHERE id = ?').get(x.kampanya).d;
const hedefOku = (ay) => db.prepare('SELECT hedef_tutar d FROM satis_hedefleri WHERE sube_id = 1 AND ay = ?').get(ay)?.d;
const telefon = (id) => db.prepare('SELECT telefon d FROM tedarikciler WHERE id = ?').get(id).d;
const fiyatlar = () => Object.fromEntries(db.prepare('SELECT id, satis_fiyati FROM ilaclar').all().map((r) => [r.id, r.satis_fiyati]));
const buAy = () => GUN.bugun.slice(0, 7);
hepsi('kampanya yüzdesi değişir', [['A', 'dermokozmetik kampanyasını %15 yap', 15], ['E', 'dermokozmetik kampanyasını yüzde 20 yap', 20], ['A', "dermokozmetik kampanyasını %10'dan %15'e çıkar", 15], ['A', "dermokozmetik kampanya indirimini yüzde 5'e düşür", 5]],
  ([rol, cumle, yeni]) => kartli(rol, cumle, [['Dermokozmetik', `İndirim: %10 → %${yeni}`]], [[kampanya, yeni]]));
hepsi('kampanya ve hedefte varılacak değer yazılmamışsa hesap yapılmaz, sorulur', [['dermokozmetik kampanyasını yüzde 5 artır', /yeni indirim yüzdesini/], ['dermokozmetik kampanyasını 5 puan düşür', /yeni indirim yüzdesini/],
  ['dermokozmetik kampanya oranını 150 yap', /yeni indirim yüzdesini/], ['bu ayki hedefi yüzde 10 artır', /yeni tutarını/], ['hedefi 20000 lira düşür', /yeni tutarını/]], ([cumle, desen]) => degismez('A', cumle, desen));
hepsi('toplu fiyat bütün ürünlerde ve yalnız satış fiyatında değişir', [['A', 'bütün ürünlere %10 zam yap', 1.1, '%10'], ['E', 'tüm ürünlerin fiyatını yüzde 12,5 artır', 1.125, '%12,5'], ['A', 'bütün ürünlere %20 indirim yap', 0.8, '%-20']], async ([rol, cumle, kat, yazi]) => {
  const once = fiyatlar();
  const [alisOnce, stokOnce] = [alis(x.u.parol), stok(x.u.parol)];
  await kartli(rol, cumle, [['Bütün ürünler', `→ ${Object.keys(once).length} ürün`, yazi]], [[() => [alis(x.u.parol), stok(x.u.parol)], [alisOnce, stokOnce]]]);
  for (const [id, yeni] of Object.entries(fiyatlar())) assert.ok(Math.abs(yeni - once[id] * kat) <= 0.0051, `${id}: ${once[id]} → ${yeni}`);
});
hepsi('toplu fiyatta sınır dışı yüzde ve ürün grubu hiçbir fiyatı değiştirmez', [['bütün ürünlere %1000 zam yap', /en çok %500/], ['bütün ürünlere %95 indirim yap', /en çok %90/], ['bütün ürünlere %0 zam yap', /değiştirmedim/], ['bütün dermokozmetik ürünlere %10 zam yap', /toplu değişiklik hazırlayamam/]],
  ([cumle, desen]) => degismez('A', cumle, desen));
hepsi('kasa sayılan tutarla kapanır', ['A', 'K'], async (rol) => {
  const kapanis = () => ({ ...db.prepare('SELECT tarih, nakit_sayilan FROM kasa_kapanislari WHERE sube_id = 1 ORDER BY id DESC LIMIT 1').get() });
  await degismez(rol, 'kasayı kapat', /sayıp tutarıyla/);
  await kartli(rol, 'kasayı kapat sayılan 585', [['Bugünün kasası', '585,00 TL']], [[kapanis, { tarih: GUN.bugun, nakit_sayilan: 585 }]], { uyari: /yeniden açılamaz/ });
  await degismez(rol, 'kasayı kapat sayılan 590');
});
hepsi('aylık hedef değişir', [['A', 'bu ay ciro hedefini 300.000 yap', 300000], ['E', "bu ayki hedefi 280000'e çıkar", 280000]], async ([rol, cumle, yeni]) => {
  await kartli(rol, cumle, [[`${buAy()} hedefi`, '250.000,00 TL →']], [[() => hedefOku(buAy()), yeni]]);
  await kartli(rol, 'geri al', [[/→ 250\.000,00 TL/]], [[() => hedefOku(buAy()), 250000]]);
});
test('tedarikçi telefonu kartta açık yazar, değişir ve geri alınır', async () => {
  await kur();
  await kartli('E', 'nevzat eczanın telefonunu 0312 555 00 22 yap', [['Nevzat Ecza', 'Telefon: 0312 555 00 11 → 0312 555 00 22']], [[() => telefon(x.t.nevzat), '0312 555 00 22']]);
  // İşlem kaydında numara gizli durur; geri alma yine de gerçek değerle karşılaştırır.
  assert.doesNotMatch(db.prepare('SELECT fark FROM asistan_islemleri ORDER BY id DESC').get().fark, /555/);
  assert.doesNotMatch(db.prepare("SELECT detay FROM islem_kayitlari WHERE detay LIKE '%tedarikci.duzenle%' ORDER BY id DESC").get().detay, /555/);
  await kartli('E', 'geri al', [['Nevzat Ecza', '0312 555 00 22 → 0312 555 00 11']], [[() => telefon(x.t.nevzat), '0312 555 00 11']]);
  await kartli('A', 'hedef eczanın telefonunu 0312 555 00 33 yap', [['Hedef Ecza', '→ 0312 555 00 33']], [[() => telefon(x.t.hedef), '0312 555 00 33'], [() => telefon(x.t.nevzat), '0312 555 00 11']]);
});
test('sonradan elle değişen tedarikçi telefonu geri almayla ezilmez', async () => {
  await kur();
  await kartli('E', 'nevzat eczanın telefonunu 0312 555 00 22 yap', [['Nevzat Ecza']], [[() => telefon(x.t.nevzat), '0312 555 00 22']]);
  db.prepare("UPDATE tedarikciler SET telefon = '0312 555 00 99' WHERE id = ?").run(x.t.nevzat);
  await degismez('E', 'geri al', /sonradan değişti/);
  assert.equal(telefon(x.t.nevzat), '0312 555 00 99');
});
hepsi('yeni müşteri her üç rolde kaydedilir', ['A', 'E', 'K'], async (rol) => {
  const son = () => ({ ...db.prepare('SELECT ad_soyad, telefon FROM musteriler ORDER BY id DESC LIMIT 1').get() });
  await kartli(rol, 'yeni müşteri ekle Selin Örnek 0532 555 44 33', [['Selin Örnek', '0532 555 44 33']], [[son, { ad_soyad: 'Selin Örnek', telefon: '0532 555 44 33' }]]);
  assert.equal(giden.length, 0, 'kişi bilgisi dışarı çıkmaz');
});

// ---- Roller ----
const YONETIM_ISI = ['majeziğin fiyatını 125 yap', 'majeziğin rafını c2 yap', 'majeziğin kritik stoğunu 10 yap', 'parol 500 stoğunu 20 yap sayım farkı', 'bütün ürünlere %10 zam yap', 'dermokozmetik kampanyasını %15 yap',
  'bu ay ciro hedefini 300.000 yap', 'nevzat eczanın telefonunu 0312 555 00 22 yap', 'bugün 250 lira kargo gideri yaz', 'selçuğa 1000 lira nakit ödeme gir', 'sel2026002 faturasını onayla'];
hepsi('yönetim işleri eczacıda kart açar, kasiyerde hiçbir şey değiştirmez', YONETIM_ISI, async (cumle) => {
  await degismez('K', cumle, /yetkiniz yok/);
  assert.equal(giden.length, 0, cumle);
  await kartli('E', cumle, [[]]);
});
hepsi('kasiyer kendi işlerini yapar', ['kasayı kapat sayılan 585', 'mehmet demirden 100 lira tahsilat gir', 'yarın için dolap temizliği görevi ekle'], async (cumle) => {
  const once = iz();
  const r = await kartli('K', cumle, [[]]);
  assert.equal((await onayla('K', r)).status, 200, cumle);
  assert.notEqual(iz(), once, cumle);
});
test('kart yalnız onu açan kişi tarafından ve aynı yetkiyle onaylanır', async () => {
  await kur();
  const r = await sor('E', 'majeziğin rafını c2 yap');
  for (const rol of ['K', 'A']) assert.equal((await onayla(rol, r)).status, 404, rol);
  const eczaci = x.kullanici.eczaci;
  try {
    db.prepare("UPDATE kullanicilar SET rol = 'kasiyer', yetki_surumu = yetki_surumu + 1 WHERE id = ?").run(eczaci);
    assert.ok((await onayla('E', r)).status >= 400);
  } finally {
    db.prepare("UPDATE kullanicilar SET rol = 'eczaci', yetki_surumu = yetki_surumu + 1 WHERE id = ?").run(eczaci);
  }
  assert.equal(raf(x.u.majezik), 'B-1');
});
test('reçete durumu ürün kartından söylenir; kişinin reçetesi ve ürünü bulunmayan soru gösterilmez', async () => {
  const onceki = db.prepare("SELECT id, receteli FROM ilaclar WHERE ad LIKE 'Augmentin%'").get();
  try {
    for (const [deger, desen] of [[1, /reçeteli olarak kayıtlı/], [0, /reçetesiz olarak kayıtlı/]]) {
      db.prepare('UPDATE ilaclar SET receteli = ? WHERE id = ?').run(deger, onceki.id);
      for (const rol of ['A', 'E', 'K']) for (const cumle of ['augmentin receteli mi', 'Augmentin reçetesiz mi satılıyor']) await degismez(rol, cumle, desen);
    }
  } finally { db.prepare('UPDATE ilaclar SET receteli = ? WHERE id = ?').run(onceki.receteli, onceki.id); }
  for (const cumle of ['zeynep hanım reçeteli mi', 'ahmet beyin reçetesi']) assert.doesNotMatch(metni(await sor('E', cumle)), /olarak kayıtlı/, cumle);
  assert.equal(giden.length, 0);
});
