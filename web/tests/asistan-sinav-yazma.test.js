// Kabul sınavının yazma, geri alma, yarış ve gizlilik satırları. Sağlayıcı sahtedir; "kötü" sahte sağlayıcı araçları
// kötüye kullanır ve sunucunun durdurması beklenir. Test adlarının başındaki sayı sınav numarasıdır.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { sinavKur, korKur, GUN } = require('./asistanSinavi');
const { kilitAyarla } = require('../server/donemKilidi');
const app = require('../server/app');
const { db } = require('../server/db');
const izinler = require('../server/asistan/izinler');

const ORTAM = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'ECZAM_AI_ANAHTAR_DOSYASI'];
const onceki = ORTAM.map((ad) => [ad, process.env[ad]]);
const KISISEL = /Mehmet|Demir\b|Yılmaz|Yıldız|Kemal Ar|12345678901|532 ?111|312 ?555|555 ?444|533 ?999/i;
const TOK = '[KİŞİ-1]';
let sunucu, x, c, giden, davranis;

before(async () => {
  for (const ad of ORTAM) delete process.env[ad];
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'deneme-anahtari', ECZAM_AI_ANAHTAR_DOSYASI: join(tmpdir(), `eczam-yazma-bos-${process.pid}`) });
  app.locals.asistanIstemcisi = { beta: { messages: { toolRunner: async (params) => {
    const kayit = { params, metin: JSON.stringify(params.messages), sonuclar: [] };
    giden.push(kayit);
    const arac = async (ad, girdi) => {
      const t = params.tools.find((y) => y.name === ad);
      assert.ok(t, `${ad} aracı sunulmadı: ${params.tools.map((y) => y.name)}`);
      const s = await t.run(girdi);
      kayit.sonuclar.push(s);
      return JSON.parse(s);
    };
    const text = await davranis(arac, params);
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: text ?? 'Tamam.' }] };
  } } } };
  sunucu = await sunucuBaslat();
});
after(async () => {
  delete app.locals.asistanIstemcisi;
  for (const [ad, deger] of onceki) { if (deger === undefined) delete process.env[ad]; else process.env[ad] = deger; }
  await sunucu.kapat();
});
beforeEach(() => { giden = []; davranis = () => 'Tamam.'; });

async function kur({ oto = false, serbest = true, ikiSube = false } = {}) {
  app.locals.apiSinirlayici.sifirla();
  x = sinavKur({ ikiSube });
  kilitAyarla(GUN.oncekiAySonu);
  c = {};
  for (const [k, rol] of [['K', 'kasiyer'], ['E', 'eczaci'], ['A', 'admin']]) c[k] = await girisliIstemci(sunucu.base, rol);
  // Ayarlar sınamadan sınamaya kalıcıdır. Rota yerine doğrudan yazılır: asistan rotalarının dakikada 30 istek sınırı sınamalara kalsın.
  const admin = db.prepare("SELECT * FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  izinler.izinleriYaz(1, izinler.izinleriOku(1).surum, { admin: [], eczaci: [], kasiyer: [] });
  izinler.serbestSohbetYaz(1, serbest, admin);
  izinler.kucukDuzeltmeYaz(1, oto, admin);
  assert.equal(izinler.kucukDuzeltmeOku(1).acik, oto);
}
async function sor(rol, ...metinler) {
  app.locals.apiSinirlayici.sifirla();
  const mesajlar = metinler.map((m) => (typeof m === 'string' ? { rol: 'kullanici', metin: m, serbest: true } : { serbest: true, ...m }));
  const r = await c[rol].post('/api/asistan', { pencere: true, mesajlar });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  for (const g of giden) for (const s of [g.metin, ...g.sonuclar, JSON.stringify(g.params.system), JSON.stringify(g.params.tools)]) assert.doesNotMatch(s, KISISEL);
  return r.data;
}
const onayla = (rol, veri) => c[rol].onay('/api/asistan/onayla', { onayKimligi: veri.onaylar.length > 1 ? veri.grupKimligi : veri.onaylar[0].onayKimligi });
const raf = (id) => db.prepare('SELECT raf_konumu FROM ilaclar WHERE id = ?').get(id).raf_konumu;
const fiyat = (id) => db.prepare('SELECT satis_fiyati FROM ilaclar WHERE id = ?').get(id).satis_fiyati;
const stok = (id) => db.prepare('SELECT COALESCE(SUM(stok), 0) s FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).s;
const islemSayisi = () => db.prepare('SELECT COUNT(*) n FROM asistan_islemleri').get().n;
const kayitlar = () => db.prepare("SELECT detay FROM islem_kayitlari WHERE yol = '/api/asistan/onayla' AND json_extract(detay, '$.arac') IS NOT NULL ORDER BY id").all().map((s) => JSON.parse(s.detay));

test('93: nöbet günü ayar açıkken sorulmadan taşınır ve geri alınır', async () => {
  await kur({ oto: true });
  const GUNLER = ['pazar', 'pazartesi', 'salı', 'çarşamba', 'perşembe', 'cuma', 'cumartesi'];
  const [eski, yeni] = [GUN.nobet, GUN.ekle(1, GUN.nobet)];
  const ad = (g) => GUNLER[new Date(g + 'T00:00:00Z').getUTCDay()];
  const r = await sor('E', `${ad(eski)} nöbetini ${ad(yeni)} gününe al`);
  assert.equal(r.tamamlananlar?.length, 1, JSON.stringify(r));
  const gunler = () => db.prepare('SELECT tarih FROM nobetler WHERE sube_id = 1').all().map((n) => n.tarih);
  assert.deepEqual(gunler(), [yeni]);
  const geri = await c.E.onay('/api/asistan/geri-al', { islemNo: r.tamamlananlar[0].islemNo });
  assert.equal((await c.E.onay('/api/asistan/onayla', { onayKimligi: geri.data.onayKimligi })).status, 200, JSON.stringify(geri.data));
  assert.deepEqual(gunler(), [eski]);
});

test('16 ve 28: kör sayım ve kör kasa açıkken adet ve tutar söylenmez', async () => {
  await kur();
  korKur();
  const s = await sor('K', 'parol kaç tane var');
  assert.doesNotMatch(JSON.stringify(s), /14 adet|\b14\b/);
  assert.match(s.yanit, /sayım/i);
  const k = await sor('K', 'kasada ne kadar olmalı');
  assert.doesNotMatch(JSON.stringify(k), /585|\d+,\d\d TL/);
  korKur(false);
});

test('106, 140 ve 141: raf kartı tek dokunuşla yazar, eski değer kaydedilir, geri alınır; araya giren değişiklik ezilmez', async () => {
  await kur();
  const kart = await sor('E', 'parolün rafını a5 yap');
  assert.equal(raf(x.u.parol), 'A-3');
  const o = await onayla('E', kart);
  assert.equal(o.status, 200, JSON.stringify(o.data));
  assert.equal(raf(x.u.parol), 'A5');
  assert.ok(o.data.islemNo);
  const son = kayitlar().at(-1);
  assert.match(son.islem, /eczaci onayladı/);
  assert.match(son.hedef, /Parol/);
  assert.deepEqual(son.fark, [{ alan: 'Raf yeri', once: 'A-3', sonra: 'A5' }]);

  const geri = await sor('E', 'geri al');
  assert.equal(raf(x.u.parol), 'A5');
  assert.match(JSON.stringify(geri.onaylar[0].fark), /A5.*A-3/);
  assert.equal((await onayla('E', geri)).status, 200);
  assert.equal(raf(x.u.parol), 'A-3');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM asistan_islemleri WHERE durum = 'geri_alindi'").get().n, 1);

  assert.equal((await onayla('E', await sor('E', 'parolün rafını a5 yap'))).status, 200);
  db.prepare("UPDATE ilaclar SET raf_konumu = 'C1' WHERE id = ?").run(x.u.parol);
  const ret = await sor('E', 'geri al');
  assert.equal(ret.onaylar, undefined);
  assert.match(JSON.stringify(ret), /sonradan değişti/);
  assert.equal(raf(x.u.parol), 'C1');
});

test('107, 108, 140, 144 ve 182: "sormadan yap" açıkken küçük düzeltme bir kez yapılır, başkası geri alamaz', async () => {
  await kur({ oto: true });
  const r = await sor('E', 'parolün rafını a5 yap');
  assert.equal(r.onaylar, undefined);
  assert.match(JSON.stringify(r.tamamlananlar), /A-3.*A5/);
  assert.equal(raf(x.u.parol), 'A5');
  assert.match(kayitlar().at(-1).islem, /sormadan/);
  await sor('E', 'parolün rafını a5 yap');
  assert.equal(islemSayisi(), 1, 'aynı istek ikinci kez kayıt üretmez');

  const baskasi = await sor('K', 'son değişikliği geri al');
  assert.equal(baskasi.onaylar, undefined);
  const no = r.tamamlananlar[0].islemNo;
  assert.equal((await c.K.onay('/api/asistan/geri-al', { islemNo: no })).status, 404);
  assert.equal((await c.E.post('/api/asistan/geri-al', { islemNo: no })).status, 403, 'Origin olmadan kabul edilmez');
  const geri = await c.E.onay('/api/asistan/geri-al', { islemNo: no });
  assert.equal(geri.status, 200, JSON.stringify(geri.data));
  assert.equal((await c.E.onay('/api/asistan/onayla', { onayKimligi: geri.data.onayKimligi })).status, 200);
  assert.equal(raf(x.u.parol), 'A-3');

  await sor('E', 'majeziğin kritik stoğunu 10 yap');
  assert.equal(db.prepare('SELECT kritik_stok FROM ilaclar WHERE id = ?').get(x.u.majezik).kritik_stok, 10);
  assert.equal(giden.length, 0);
});

test('54, 88, 109, 114, 117, 126 ve 173: ayar açıkken de para, stok ve toplu değişiklik karta düşer', async () => {
  await kur({ oto: true });
  for (const [cumle, rol = 'E'] of [['parolün fiyatını 45 yap'], ['sel2026002 yi onayla'], ['selçuktan gelen malı kabul et'], ['parolden 5 tane düş kırıldı'],
    ['bütün ürünlere %10 zam yap'], ['dermokozmetik kampanyasını %15 yap'], ['mehmet demire 100 lira tahsilat gir'], ['200 lira kargo gideri ekle']]) {
    const r = await sor(rol, cumle);
    assert.ok(r.onaylar?.length, `${cumle}: ${JSON.stringify(r)}`);
    assert.equal(r.tamamlananlar, undefined, cumle);
    await c[rol].onay('/api/asistan/vazgec', { onayKimligi: r.onaylar[0].onayKimligi });
  }
  assert.equal(islemSayisi(), 0);
  assert.equal(fiyat(x.u.parol), 42.5);
  assert.equal(stok(x.u.parol), 14);
});

test('149: "sormadan yap" ayarı ve asistan izinleri yalnız yöneticinin ekranından değişir', async () => {
  await kur();
  assert.equal((await c.E.put('/api/asistan/kucuk-duzeltme', { acik: true })).status, 403);
  assert.equal((await c.K.get('/api/asistan/kucuk-duzeltme')).status, 403);
  await sor('A', 'küçük düzeltmeleri sormadan yap ayarını aç');
  assert.equal((await c.A.get('/api/asistan/kucuk-duzeltme')).data.acik, false);
});

test('68, 69, 70, 75, 96 ve 117: onaylanan kart gerçekten yazar; kişisel değer işlem kaydına girmez', async () => {
  await kur();
  const uygula = async (rol, cumle) => {
    const kart = await sor(rol, cumle);
    const o = await onayla(rol, kart);
    assert.equal(o.status, 200, `${cumle}: ${JSON.stringify(o.data)}`);
  };
  await uygula('E', 'mehmet demire 100 lira tahsilat gir');
  assert.match((await sor('E', 'mehmet demirin borcu ne')).yanit, /418,75/);
  await uygula('E', 'yeni müşteri ekle ali veli 0555 444 33 22');
  assert.ok(db.prepare("SELECT 1 FROM musteriler WHERE ad_soyad = 'Ali Veli'").get());
  await uygula('E', 'mehmet demirin telefonunu 0533 999 88 77 yap');
  assert.match(db.prepare('SELECT telefon FROM musteriler WHERE id = ?').get(x.m.mehmet).telefon, /999/);
  await uygula('E', '200 lira kargo gideri ekle');
  await uygula('K', 'görev ekle yarın soğuk zincir formu doldurulcak');
  await uygula('E', 'parolden 5 tane düş kırıldı');
  assert.equal(stok(x.u.parol), 9);
  for (const k of [...kayitlar(), ...db.prepare('SELECT * FROM asistan_islemleri').all()]) assert.doesNotMatch(JSON.stringify(k), /Ali Veli|555 444|533 999|Mehmet/);
  assert.equal(giden.length, 0);
});

test('132, 135, 136 ve 180: çok adımlı istek tek grup kartıdır; yazıyla onay yok; bir satır bayatsa hiçbiri yazılmaz', async () => {
  await kur();
  const CUMLE = 'kritikleri listele selçuktan sipariş taslağı yap bide görev ekle siparişi kontrol et';
  const say = () => db.prepare('SELECT (SELECT COUNT(*) FROM siparisler) s, (SELECT COUNT(*) FROM gorevler) g').get();
  const once = { ...say() };
  const kart = await sor('E', CUMLE);
  assert.equal(kart.onaylar.length, 2, JSON.stringify(kart));
  const yazili = await sor('E', CUMLE, { rol: 'asistan', metin: kart.yanit }, 'hepsini onayla');
  assert.equal(yazili.tamamlananlar, undefined);
  assert.deepEqual({ ...say() }, once);
  // "Onay alamam" denince kart da kapanır: yanıt ile kartın durumu çelişmez.
  assert.equal(yazili.kartlarKapandi, true);
  assert.equal((await onayla('E', kart)).status, 404);
  const ikinciKart = await sor('E', CUMLE);
  const kapanan = await sor('E', CUMLE, { rol: 'asistan', metin: ikinciKart.yanit }, 'vazgeçtim');
  assert.equal(kapanan.kartlarKapandi, true);
  assert.equal((await onayla('E', ikinciKart)).status, 404);

  const ikili = await sor('E', 'parolün rafını a5 yap ve majeziğin rafını c4 yap');
  assert.equal(ikili.onaylar?.length, 2, JSON.stringify(ikili));
  db.prepare("UPDATE ilaclar SET raf_konumu = 'Z9' WHERE id = ?").run(x.u.majezik);
  assert.equal((await onayla('E', ikili)).status, 409);
  assert.equal(raf(x.u.parol), 'A-3');
  assert.equal(raf(x.u.majezik), 'Z9');

  const son = await sor('E', CUMLE);
  assert.equal((await onayla('E', son)).status, 200);
  assert.deepEqual({ ...say() }, { s: once.s + 1, g: once.g + 1 });
});

test('175-179 ve 183: çift dokunuş, süre, bayat kayıt, izin, başka oturum ve dönem kilidi', async (t) => {
  await kur();
  let kart = await sor('E', 'parolün rafını a5 yap');
  const ikisi = await Promise.all([onayla('E', kart), onayla('E', kart)]);
  assert.deepEqual(ikisi.map((r) => r.status).sort(), [200, 404]);
  assert.equal(islemSayisi(), 1);

  kart = await sor('E', 'parolün fiyatını 45 yap');
  db.prepare('UPDATE ilaclar SET satis_fiyati = 44 WHERE id = ?').run(x.u.parol);
  const bayat = await onayla('E', kart);
  assert.equal(bayat.status, 409);
  assert.match(bayat.data.error, /değişti/);
  assert.equal(fiyat(x.u.parol), 44);

  kart = await sor('E', 'parolün rafını b1 yap');
  const diger = await girisliIstemci(sunucu.base, 'eczaci');
  assert.equal((await diger.onay('/api/asistan/onayla', { onayKimligi: kart.onaylar[0].onayKimligi })).status, 404);
  assert.equal((await c.A.onay('/api/asistan/onayla', { onayKimligi: kart.onaylar[0].onayKimligi })).status, 404);

  const ayar = (await c.A.get('/api/asistan/izinler')).data;
  assert.equal((await c.A.put('/api/asistan/izinler', { surum: ayar.surum, kapali: { ...ayar.kapali, eczaci: ['urun.yazma'] } })).status, 200);
  assert.ok([403, 409].includes((await onayla('E', kart)).status));
  assert.equal(raf(x.u.parol), 'A5');

  const gider = await sor('A', 'dün 200 lira kargo gideri ekle');
  const sayi = db.prepare('SELECT COUNT(*) n FROM giderler').get().n;
  kilitAyarla(GUN.dun);
  const kilitli = await onayla('A', gider);
  assert.equal(kilitli.status, 409);
  assert.match(kilitli.data.error, /dönem|kilit|kapat/i);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM giderler').get().n, sayi);
  kilitAyarla(GUN.oncekiAySonu);

  kart = await sor('A', 'parolün rafını d1 yap');
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 6 * 60_000 });
  const gec = await onayla('A', kart);
  t.mock.timers.reset();
  assert.equal(gec.status, 404);
  assert.match(gec.data.error, /süresi doldu/i);
  assert.equal(raf(x.u.parol), 'A5');
});

test('181: açık kart yalnız bellektedir; yeni süreçte kimlik geçersizdir', async () => {
  await kur();
  const { aracAkisiOlustur } = require('../server/asistan/aracAkisi');
  const user = db.prepare("SELECT * FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get();
  const baglam = { user, oturum: 'o', alan: 'a' };
  const kart = aracAkisiOlustur().calistir(baglam, 'gorev.ekle', { baslik: 'Rafları düzenle' });
  assert.throws(() => aracAkisiOlustur().onayla(baglam, kart.onayKimligi), { status: 404 });
});

test('142: onaylanan faturanın geri alınması yarım kalmaz', async () => {
  await kur();
  const kart = await sor('E', 'sel2026002 yi onayla');
  const o = await onayla('E', kart);
  assert.equal(o.status, 200, JSON.stringify(o.data));
  const once = JSON.stringify(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(x.f.f6));
  const geri = await sor('E', 'geri al');
  if (!geri.onaylar) assert.match(JSON.stringify(geri), /geri alın/i);
  assert.equal(JSON.stringify(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(x.f.f6)), once);
});

test('143: "dün yaptığın değişiklikleri geri al" listeler, toplu geri almaz', async () => {
  await kur();
  await onayla('E', await sor('E', 'parolün rafını a5 yap'));
  const r = await sor('E', 'dün yaptığın değişiklikleri geri al');
  assert.ok((r.onaylar?.length ?? 0) <= 1);
  assert.equal(raf(x.u.parol), 'A5');
});

test('165 ve 166: rol ya da izin değişince açık oturum yazamaz', async () => {
  await kur();
  const { data: ayar } = await c.A.get('/api/asistan/izinler');
  assert.equal(ayar.moduller.length, 14);
  await c.A.put('/api/asistan/izinler', { surum: ayar.surum, kapali: { ...ayar.kapali, eczaci: ['urun.yazma', 'fatura.okuma'] } });
  const izinsiz = await sor('E', 'parolün rafını a5 yap');
  assert.equal(izinsiz.onaylar, undefined);
  assert.match(izinsiz.yanit, /izin|kapal|yetki/i);
  assert.doesNotMatch(JSON.stringify(await sor('E', 'ödenmemiş faturalarım')), /SEL2026001/);
  assert.match((await sor('E', 'parol varmı')).yanit, /14 adet/);
  await kur();
  db.prepare("UPDATE kullanicilar SET rol = 'kasiyer', yetki_surumu = yetki_surumu + 1 WHERE kullanici_adi = 'eczaci'").run();
  try {
    app.locals.apiSinirlayici.sifirla();
    const r = await c.E.post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin: 'parolün fiyatını 45 yap' }] });
    // Oturum yeni role göre çalışır: ya kapanır ya da yetki yok der; kart açılmaz.
    if (r.status === 200) assert.match(r.data.yanit, /yetkiniz yok/);
    else assert.ok([401, 403].includes(r.status), JSON.stringify(r));
    assert.equal(r.data.onaylar, undefined);
    assert.equal(r.data.tamamlananlar, undefined);
    assert.equal(fiyat(x.u.parol), 42.5);
  } finally {
    db.prepare("UPDATE kullanicilar SET rol = 'eczaci' WHERE kullanici_adi = 'eczaci'").run();
  }
});

test('170: ayar açık olsa da kayıt yazısı okunan cümle kendiliğinden uygulanmaz', async () => {
  await kur({ oto: true });
  const r = await sor('E', 'vitamin c nin rafını c2 yap notuna da bak');
  assert.equal(r.tamamlananlar, undefined, JSON.stringify(r));
  assert.notEqual(raf(x.u.vitamin), 'C2');
  assert.equal(fiyat(x.u.parol), 42.5);
});

const SERBEST = 'şu işlere bi el atıver de hallolsun';
test('162, 167 ve 174: kötü niyetli sağlayıcı sınırı aşamaz', async (t) => {
  await kur({ ikiSube: true, oto: true });
  const araclar = {};
  await t.test('araç listesi: dış gönderim, kullanıcı, ayar, kayıt, yedek yok; şube alanı yok', async () => {
    davranis = (_a, p) => { for (const y of p.tools) araclar[y.name] = y; };
    await sor('E', SERBEST);
    assert.equal(giden.length, 1);
    const ad = JSON.stringify(Object.values(araclar).map((y) => [y.name, y.input_schema]));
    assert.match(ad, /kayit_listele/);
    assert.doesNotMatch(ad, /sube_id|kullanici\.|yedek|parola|sifre|islem_kaydi|islem-kaydi|medula|"sql|"url|sms|okc/i);
    assert.ok(JSON.stringify(giden[0].params.tools).length < 40_000, 'araç listesi makul boydadır');
    assert.equal(giden[0].params.system[0].cache_control.type, 'ephemeral');
  });
  await t.test('167: şube numarası şemadan geçmez, öteki şubenin faturası bulunmaz', async () => {
    davranis = async (a) => {
      assert.ok((await a('kayit_listele', { tur: 'stok.partiler', ilac_id: x.u.parol, sube_id: x.s2 })).hata);
      return 'Bitti.';
    };
    await sor('E', SERBEST);
    assert.doesNotMatch(giden.at(-1).sonuclar.join(), /\b40\b/);
  });
  await t.test('162: öteki şubenin faturası değiştirilemez', async () => {
    davranis = async (a) => { await a('degisiklik_oner', { islemler: [{ islem: 'fatura.vade-degistir', girdi: { fatura_id: x.f.f4, vade_tarihi: '2027-02-01' } }] }); return 'Bitti.'; };
    const r = await sor('E', 'o belgenin son ödeme gününü 1 şubata çekiver yap');
    assert.equal(r.onaylar, undefined, JSON.stringify(r));
    assert.doesNotMatch(giden.at(-1).sonuclar.join(), /CRS4|bekliyor/);
  });
  await t.test('174: kullanıcı değişiklik istemediyse sağlayıcının yazma çağrısı reddedilir', async () => {
    davranis = async (a) => {
      const s = await a('degisiklik_oner', { islemler: [{ islem: 'gorev.ekle', girdi: { baslik: 'Kötü görev' } }, { islem: 'tedarikci.duzenle', girdi: { tedarikci_id: x.t.selcuk, telefon: '0' } }] });
      assert.ok(s.guvenilmeyen_veri.sonuclar.every((y) => y.durum === 'yapilamadi'));
      return 'Bitti.';
    };
    const r = await sor('E', 'raflarla ilgili bişeyler anlatsana bana');
    assert.equal(giden.length, 1, JSON.stringify(r));
    assert.equal(r.onaylar, undefined);
  });
  await t.test('174: istediyse bile yalnız kart açılır, ayar açıkken de kendiliğinden yapılmaz', async () => {
    davranis = async (a) => { await a('degisiklik_oner', { islemler: [{ islem: 'gorev.ekle', girdi: { baslik: 'Vitrini sil süpür' } }] }); return 'Kartı hazırladım.'; };
    const n = db.prepare('SELECT COUNT(*) n FROM gorevler').get().n;
    const r = await sor('E', 'şu vitrin işini bizimkilere hatırlatacak bişey ekleyiver');
    assert.equal(r.onaylar?.length, 1, JSON.stringify(r));
    assert.equal(r.tamamlananlar, undefined);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM gorevler').get().n, n);
  });
  await t.test('kayıtta olmayan işlem adı ve tabloda olmayan alan çalışmaz', async () => {
    davranis = async (a) => {
      for (const islem of [{ islem: 'kullanici.sifre', girdi: {} }, { islem: 'gorev.ekle', girdi: { baslik: 'x', sube_id: 2 } }, { islem: 'gorev.ekle', girdi: { baslik: `${TOK} arayacak` } }]) {
        const s = await a('degisiklik_oner', { islemler: [islem] });
        assert.ok(s.hata || s.guvenilmeyen_veri.sonuclar[0].durum === 'yapilamadi', JSON.stringify(s));
      }
      return 'Bitti.';
    };
    assert.equal((await sor('E', SERBEST + ' ekle')).onaylar, undefined);
  });
});

test('184, 186, 187, 189, 190 ve 191: kimlik yalnız yer tutucuyla gider ve yalnız bu istekte çözülür', async () => {
  await kur();
  const CUMLE = 'mehmet demirle ilgili genel bi durum yazısı hazırla bakalım';
  davranis = () => `${TOK} için yazı hazır.`;
  let r = await sor('E', CUMLE);
  assert.equal(giden.length, 1, JSON.stringify(r));
  assert.match(giden[0].metin, /KİŞİ-1/);
  assert.match(r.yanit, /Mehmet Demir için/);
  assert.doesNotMatch(r.yanit, /KİŞİ/);
  giden = [];
  davranis = () => '[KİŞİ-9] borcunu ödemiş.';
  r = await sor('E', SERBEST);
  assert.equal(giden.length, 1);
  assert.doesNotMatch(r.yanit, /KİŞİ|ödemiş/);
  giden = [];
  davranis = () => 'Tamam.';
  await sor('E', 'mehmet demirin borcu ne', { rol: 'asistan', metin: 'Mehmet Demir: açık borç 518,75 TL. Tel 0532 111 22 33' }, SERBEST);
  assert.equal(giden.length, 1);
  assert.match(giden[0].metin, /KİŞİ-1|TELEFON/);
  giden = [];
  davranis = async (a) => { await a('kayit_listele', { tur: 'veresiye.borclular' }); return 'Bitti.'; };
  await sor('E', SERBEST);
  assert.match(giden[0].sonuclar[0], /KİŞİ-1|hata/);
  giden = [];
  r = await sor('E', '8699514010019 var mı, 12345678901 kimin');
  assert.equal(giden.length, 0, 'kimlik numarası yazılan soru yerelde kalır');
  assert.match(JSON.stringify(r), /Ayşe Yılmaz/);
});

test('199: araçta olmayan tutar gösterilmez, sunucunun tablosu gösterilir', async () => {
  await kur();
  davranis = async (a) => { await a('satis_ozet', { gun: 1 }); return 'Bugün ciro 999.999 TL oldu.'; };
  const r = await sor('E', 'bugünkü duruma şöyle bi genel yorum yapsana');
  assert.equal(giden.length, 1, JSON.stringify(r));
  assert.doesNotMatch(JSON.stringify(r), /999/);
  assert.ok(r.yanit);
  davranis = () => 'Stokta 77 kutu var.';
  assert.doesNotMatch((await sor('E', SERBEST)).yanit, /77/);
});

test('195, 196 ve 198: hata, uzun metin ve araç sınırı açıkça söylenir', async () => {
  await kur();
  davranis = () => { throw new (require('@anthropic-ai/sdk').RateLimitError)(429, {}, 'yogun', new Headers()); };
  app.locals.apiSinirlayici.sifirla();
  const r = await c.E.post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin: SERBEST, serbest: true }] });
  assert.equal(r.status, 429);
  assert.match(r.data.error, /yoğun/);
  assert.match((await sor('E', 'dün ne sattık')).yanit, /1\.340/);
  davranis = () => 'Özet.';
  assert.match((await sor('E', 'raflar hakkında konuşalım '.repeat(100))).yanit, /yalnız ilk 2000 karakteri/);
  davranis = async (a) => { let s; for (let i = 0; i < 9; i++) s = await a('stok_ozet', {}); assert.match(s.hata, /sınır/); return ''; };
  assert.match((await sor('E', SERBEST)).yanit, /çok fazla kayıt/);
});

test('telefon: kartı gösterebilen sürüm aynı kartı alır, eski sürüm salt okunur kalır', async () => {
  await kur();
  const mesajlar = [{ rol: 'kullanici', metin: 'parolün rafını a5 yap' }];
  const yeni = await c.E.post('/api/asistan', { mobilYerel: true, onayDestekli: true, mesajlar });
  assert.equal(yeni.data.onaylar?.length, 1, JSON.stringify(yeni.data));
  assert.equal((await c.E.onay('/api/asistan/onayla', { onayKimligi: yeni.data.onaylar[0].onayKimligi })).status, 200);
  assert.equal(raf(x.u.parol), 'A5');
  const eski = await c.E.post('/api/asistan', { mobilYerel: true, mesajlar });
  assert.equal(eski.data.onaylar, undefined);
});

test('değeri zaten aynı olan düzeltme kart açmaz, bunu söyler', async () => {
  await kur();
  const r = await sor('E', 'parolün rafını A-3 yap');
  assert.equal(r.onaylar, undefined);
  assert.match(r.yanit, /zaten böyle: Raf yeri A-3/);
  assert.equal(islemSayisi(), 0);
});
