const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Yalnız bellek içi veritabanı ve bu testin oluşturduğu geçici belge dizini kullanılır.
const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sube-rol-'));
const ortamAdlari = ['ECZAM_FATURA_KLASORU', 'ECZAM_AI_ANAHTAR_DOSYASI', 'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'ANTHROPIC_AUTH_TOKEN'];
const oncekiOrtam = Object.fromEntries(ortamAdlari.map((ad) => [ad, process.env[ad]]));
process.env.ECZAM_FATURA_KLASORU = path.join(gecici, 'faturalar');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(gecici, 'olmayan-anahtar');
for (const ad of ortamAdlari.slice(2)) delete process.env[ad];

const { sunucuBaslat, istemci, girisliIstemci, sahteSayfaOcr } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const yzIstemci = require('../server/yzIstemci');
const { griPngYaz } = require('../server/faturaKisiselMaske');

function sayfa(no) {
  const gri = new Uint8Array(60 * 40).fill(255);
  gri[0] = no;
  return `data:image/png;base64,${griPngYaz({ genislik: 60, yukseklik: 40, gri }).toString('base64')}`;
}

let sunucu;
let admin;
let eczaciA;
let eczaciB;
let kasiyer;
let subeA;
let subeB;
let ilacId;
let faturaA;
let faturaB;
let satisA;
let satisB;
let musteriA;
let musteriB;

async function istek(c, yontem, yol, govde = {}) {
  app.locals.apiSinirlayici.sifirla();
  return c[yontem](yol, govde);
}

function basarili(r, durum) {
  assert.equal(r.status, durum, JSON.stringify(r.data));
  return r.data;
}

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaciA = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  subeA = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().sube_id;
  subeB = basarili(await istek(admin, 'post', '/api/subeler', { ad: 'Sentetik İzolasyon B' }), 201).id;
  const sifre = randomUUID();
  basarili(await istek(admin, 'post', '/api/kullanicilar', {
    kullanici_adi: 'sentetik_eczaci_b', ad_soyad: 'Sentetik Kullanıcı B', rol: 'eczaci', sube_id: subeB, sifre
  }), 201);
  eczaciB = istemci(sunucu.base);
  basarili(await eczaciB.girisYap('sentetik_eczaci_b', sifre), 200);
  basarili(await eczaciB.post('/api/auth/sifre-degistir', { mevcut_sifre: sifre, yeni_sifre: randomUUID() }), 200);

  ilacId = basarili(await istek(eczaciA, 'post', '/api/ilaclar', {
    ad: 'Sentetik İzolasyon Ürünü', barkod: '8690000000024', stok: 17, satis_fiyati: 10, alis_fiyati: 5, receteli: false
  }), 201).id;
  basarili(await istek(eczaciB, 'post', `/api/ilaclar/${ilacId}/stok`, { tip: 'giris', adet: 83, parti_no: 'SENTETIK-B' }), 200);
  musteriA = basarili(await istek(eczaciA, 'post', '/api/musteriler', { ad_soyad: 'Sentetik Müşteri A' }), 201).id;
  musteriB = basarili(await istek(eczaciB, 'post', '/api/musteriler', { ad_soyad: 'Sentetik Müşteri B' }), 201).id;
  satisA = basarili(await istek(eczaciA, 'post', '/api/satislar', {
    kalemler: [{ ilac_id: ilacId, adet: 1 }], odeme_tipi: 'nakit', musteri_id: musteriA
  }), 201).id;
  satisB = basarili(await istek(eczaciB, 'post', '/api/satislar', {
    kalemler: [{ ilac_id: ilacId, adet: 1 }], odeme_tipi: 'nakit', musteri_id: musteriB
  }), 201).id;
  faturaA = basarili(await istek(eczaciA, 'post', '/api/faturalar', { sayfalar: [sayfa(1)] }), 201).id;
  faturaB = basarili(await istek(eczaciB, 'post', '/api/faturalar', { sayfalar: [sayfa(2)] }), 201).id;
});

after(async () => {
  if (sunucu) await sunucu.kapat();
  for (const ad of ortamAdlari) {
    if (oncekiOrtam[ad] === undefined) delete process.env[ad];
    else process.env[ad] = oncekiOrtam[ad];
  }
  fs.rmSync(gecici, { recursive: true, force: true });
});

test('fatura: kendi şubesi açılır; diğer şubenin listesi, belgesi ve değişiklikleri kapalıdır', async () => {
  for (const [c, kendi, diger] of [[eczaciA, faturaA, faturaB], [eczaciB, faturaB, faturaA]]) {
    basarili(await istek(c, 'get', `/api/faturalar/${kendi}`), 200);
    basarili(await istek(c, 'get', `/api/faturalar/${kendi}/sayfa/1`), 200);
    const liste = basarili(await istek(c, 'get', `/api/faturalar?sube_id=${diger === faturaB ? subeB : subeA}`), 200);
    assert.ok(liste.some((f) => f.id === kendi));
    assert.ok(!liste.some((f) => f.id === diger));
    const once = db.prepare('SELECT * FROM faturalar WHERE id = ?').get(diger);
    for (const [yontem, ek, govde] of [
      ['get', ''], ['get', '/sayfa/1'], ['get', '/gecmis'], ['get', '/kaynaklar'],
      ['put', '', { notlar: 'Şubeler arası değişiklik' }], ['del', '']
    ]) {
      basarili(await istek(c, yontem, `/api/faturalar/${diger}${ek}`, govde), 404);
      assert.deepEqual(db.prepare('SELECT * FROM faturalar WHERE id = ?').get(diger), once);
    }
  }
});

test('stok: sorgu ve gövdedeki başka şube kimliği stok kapsamını değiştiremez', async () => {
  const stok = (sube) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(ilacId, sube).stok;
  const onceA = stok(subeA);
  const onceB = stok(subeB);
  assert.notEqual(onceA, onceB, 'Şubelerin stokları ayırt edilebilmeli');
  assert.equal(basarili(await istek(eczaciB, 'get', `/api/ilaclar/${ilacId}`), 200).stok, onceB);
  for (const c of [eczaciA, kasiyer]) {
    for (const sube of [subeB, 'all']) {
      const urun = basarili(await istek(c, 'get', `/api/ilaclar/${ilacId}?sube_id=${sube}`), 200);
      assert.equal(urun.stok, onceA);
      for (const yol of [`/api/ilaclar?sube_id=${sube}`, `/api/ilaclar/ara?q=Sentetik&sube_id=${sube}`]) {
        const liste = basarili(await istek(c, 'get', yol), 200);
        assert.equal((Array.isArray(liste) ? liste : liste.satirlar).find((i) => i.id === ilacId).stok, onceA);
      }
      const hareketler = basarili(await istek(c, 'get', `/api/ilaclar/${ilacId}/hareketler?sube_id=${sube}`), 200);
      assert.ok(hareketler.length > 0);
      assert.ok(hareketler.every((h) => h.sube_id === subeA));
      const partiler = basarili(await istek(c, 'get', `/api/ilaclar/${ilacId}/partiler?sube_id=${sube}`), 200);
      assert.ok(partiler.every((p) => p.sube_id === subeA));
    }
  }
  basarili(await istek(eczaciA, 'post', `/api/ilaclar/${ilacId}/stok`, { tip: 'giris', adet: 2, sube_id: subeB }), 200);
  assert.equal(stok(subeB), onceB);
  assert.equal(stok(subeA), onceA + 2);
  const partiB = db.prepare('SELECT id FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ?').get(ilacId, subeB).id;
  basarili(await istek(eczaciA, 'post', `/api/ilaclar/${ilacId}/stok`, {
    tip: 'cikis', adet: 1, sube_id: subeB, parti_id: partiB
  }), 404);
  assert.equal(stok(subeB), onceB);
  assert.equal(stok(subeA), onceA + 2);
});

test('satış: başka şube listelenemez, fişi okunamaz veya iade ile değiştirilemez', async () => {
  for (const c of [eczaciA, kasiyer]) {
    basarili(await istek(c, 'get', `/api/satislar/${satisA}`), 200);
    for (const sube of [subeB, 'all']) {
      const liste = basarili(await istek(c, 'get', `/api/satislar?sube_id=${sube}`), 200);
      assert.ok(liste.some((s) => s.id === satisA));
      assert.ok(!liste.some((s) => s.id === satisB));
    }
    for (const ek of ['', '/kullanim-etiketleri']) basarili(await istek(c, 'get', `/api/satislar/${satisB}${ek}`), 404);
  }
  basarili(await istek(eczaciA, 'get', `/api/iadeler/satis/${satisA}`), 200);
  basarili(await istek(eczaciA, 'get', `/api/iadeler/satis/${satisB}`), 404);
  const once = db.prepare('SELECT * FROM satislar WHERE id = ?').get(satisB);
  const kalem = db.prepare('SELECT id FROM satis_kalemleri WHERE satis_id = ?').get(satisB);
  const stokB = db.prepare('SELECT * FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(ilacId, subeB);
  basarili(await istek(eczaciA, 'post', '/api/iadeler', {
    satis_id: satisB, kalemler: [{ satis_kalem_id: kalem.id, adet: 1 }], neden: 'Sentetik deneme'
  }), 404);
  assert.deepEqual(db.prepare('SELECT * FROM satislar WHERE id = ?').get(satisB), once);
  assert.deepEqual(db.prepare('SELECT * FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(ilacId, subeB), stokB);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM iadeler WHERE satis_id = ?').get(satisB).n, 0);
});

test('müşteri satış geçmişi: ortak kart üzerindeki satışlar etkin şubeyle sınırlıdır', async () => {
  // Müşteri kartları mevcut şemada ortaktır; bu test yalnız satış geçmişinin şube sınırını sabitler.
  // Kartın kendisini şubeye ayırmak ayrı bir şema ve eski kayıt aidiyeti kararı gerektirir.
  for (const [c, kendiMusteri, kendiSatis, digerMusteri] of [
    [eczaciA, musteriA, satisA, musteriB], [kasiyer, musteriA, satisA, musteriB],
    [eczaciB, musteriB, satisB, musteriA]
  ]) {
    const kendi = basarili(await istek(c, 'get', `/api/musteriler/${kendiMusteri}/satislar`), 200);
    assert.deepEqual(kendi.map((s) => s.id), [kendiSatis]);
    const diger = basarili(await istek(c, 'get', `/api/musteriler/${digerMusteri}/satislar?sube_id=all`), 200);
    assert.deepEqual(diger, []);
  }
});

const kasiyereKapali = [
  ['post', '/api/sistem/guncelleme/baslat'],
  ['post', '/api/yedekleme/import'], ['post', '/api/yedekleme/import-dosya'], ['post', '/api/yedekleme/import-sunucu'],
  ['put', '/api/ayarlar', { kasiyer_indirim_limiti: 100 }],
  ['post', '/api/sistem/ayarlar/ice-aktar'],
  ['get', '/api/kullanicilar'], ['post', '/api/kullanicilar'],
  ['put', '/api/kullanicilar/1', { rol: 'admin' }], ['del', '/api/kullanicilar/1'],
  ['del', '/api/kullanicilar/1/oturumlar'], ['post', '/api/kullanicilar/1/iki-adim-sifirla'],
  ['get', '/api/asistan/baglanti'], ['put', '/api/asistan/baglanti'], ['del', '/api/asistan/baglanti'],
  ['get', '/api/asistan/izinler'], ['put', '/api/asistan/izinler'],
  ['put', '/api/faturalar/yz-izni', { acik: true }], ['put', '/api/faturalar/ogrenme', { kip: 'her_zaman' }],
  ['post', '/api/faturalar', { sayfalar: [sayfa(3)], dis_aktarim_onayi: true }],
  ['post', '/api/ilaclar/1/stok', { tip: 'giris', adet: 1 }], ['post', '/api/iadeler']
];

for (const [yontem, yol, govde] of kasiyereKapali) {
  test(`kasiyer: ${yontem} ${yol} yetkiden 403 döner`, async () => {
    basarili(await istek(kasiyer, yontem, yol, govde), 403);
  });
}

test('yerel fatura yükleme: onay verilse de kapalı okuma veya eksik anahtar dış istemciyi çağırmaz', async (t) => {
  const giden = t.mock.fn(async () => ({
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: JSON.stringify({ fatura_no: 'SENTETIK-YZ-1', tarih: '2026-12-01', kalemler: [] }) }]
  }));
  const istemciKur = t.mock.method(yzIstemci, 'varsayilanIstemci', () => ({
    beta: { messages: { create: giden } }, chat: { completions: { create: giden } }
  }));
  app.locals.faturaSayfaOcr = sahteSayfaOcr();
  t.after(() => { delete app.locals.faturaSayfaOcr; });

  let no = 10;
  for (const kaliciIzin of [false, true]) {
    basarili(await istek(admin, 'put', '/api/faturalar/yz-izni', { acik: kaliciIzin }), 200);
    for (const [anahtarOrtami, kip, yerel] of [
      [null, 'her_zaman', false], ['ANTHROPIC_API_KEY', 'kapali', false],
      ['OPENAI_API_KEY', 'kapali', false], ['ANTHROPIC_API_KEY', 'her_zaman', true]
    ]) {
      await t.test(`${anahtarOrtami || 'anahtar yok'}, ${kip}, yerel=${yerel}, kalıcı izin=${kaliciIzin}`, async () => {
        delete process.env.ANTHROPIC_API_KEY;
        delete process.env.OPENAI_API_KEY;
        if (anahtarOrtami) process.env[anahtarOrtami] = 'sentetik-test-anahtari';
        basarili(await istek(admin, 'put', '/api/faturalar/ogrenme', { kip }), 200);
        const f = basarili(await istek(eczaciA, 'post', '/api/faturalar', {
          sayfalar: [sayfa(no++)], dis_aktarim_onayi: true,
          ...(yerel ? { okuma: 'yerel', ocr_metin: 'Sentetik belge' } : {})
        }), 201);
        // Yükleme setImmediate ile iş başlatabilir; HTTP yanıtından sonra olay döngüsünü de işlet.
        await new Promise((resolve) => setImmediate(resolve));
        // Sayfa sunucunun yerel OCR'ıyla okunur; okuma bitene kadar da sonrasında da dış istemci çağrılmaz
        let kayit;
        for (let i = 0; i < 200; i++) {
          kayit = basarili(await istek(eczaciA, 'get', `/api/faturalar/${f.id}`), 200);
          if (kayit.durum !== 'okunuyor') break;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        assert.notEqual(kayit.durum, 'okunuyor');
        assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_dis_aktarim_onaylari WHERE fatura_id = ?').get(f.id).n, 0);
        assert.equal(istemciKur.mock.callCount(), 0);
        assert.equal(giden.mock.callCount(), 0);
      });
    }
  }

  // Pozitif kontrol: aynı gerçek okuma/maskeleme hattı açıkken sahte dış istemciye ulaşmalı.
  process.env.ANTHROPIC_API_KEY = 'sentetik-test-anahtari';
  basarili(await istek(admin, 'put', '/api/faturalar/yz-izni', { acik: false }), 200);
  basarili(await istek(admin, 'put', '/api/faturalar/ogrenme', { kip: 'her_zaman' }), 200);
  const f = basarili(await istek(eczaciA, 'post', '/api/faturalar', { sayfalar: [sayfa(no)], dis_aktarim_onayi: true }), 201);
  for (let i = 0; i < 100; i++) {
    const d = basarili(await istek(eczaciA, 'get', `/api/faturalar/${f.id}`), 200);
    if (d.durum !== 'okunuyor') break;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.equal(istemciKur.mock.callCount(), 1);
  assert.equal(giden.mock.callCount(), 1);
  assert.notEqual(db.prepare('SELECT durum FROM faturalar WHERE id = ?').get(f.id).durum, 'okunuyor');
});
