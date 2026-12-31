const { test } = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { compileFunction } = require('node:vm');

// Gerçek kaynak modülleri, sahte SDK ve tamamen sentetik bellek içi DB.
// Açıkça tanımlanmayan bir bağımlılık çağrılırsa test durur; ağa düşülmez.
const server = join(__dirname, '../server');
const tamam = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Tamam.' }] };
const SENTETIK_TC = 12345678901; // doğrulama basamakları geçersiz test değeri
const SENTETIK_TEL = 5550000000;
const BILINMEYEN_AD = 'Zornek Deneksoy';
const hata = (status, message) => Object.assign(new Error(message), { status });
const cagrilamaz = () => { throw new Error('Testte bu bağımlılık çağrılamaz.'); };

function modul(yol, bagimliliklar) {
  const filename = join(server, yol);
  const module = { exports: {} };
  const sinirliRequire = (ad) => {
    if (!Object.hasOwn(bagimliliklar, ad)) throw new Error(`Test bağımlılığı yok: ${ad}`);
    return bagimliliklar[ad];
  };
  compileFunction(readFileSync(filename, 'utf8'), ['require', 'module', 'exports'], { filename })(sinirliRequire, module, module.exports);
  return module.exports;
}

function ortam(t, saglayici = 'anthropic') {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE musteriler(id INTEGER PRIMARY KEY, ad_soyad TEXT, telefon TEXT, anonimlestirme_tarihi TEXT);
    INSERT INTO musteriler(ad_soyad) VALUES ('Deneme Kayitli');
    CREATE TABLE subeler(id INTEGER PRIMARY KEY, ad TEXT);
    INSERT INTO subeler VALUES (1,'Sentetik Sube'),(2,'Diger Sube');
    CREATE TABLE asistan_islemleri(id INTEGER PRIMARY KEY, sube_id INTEGER, kullanici_id INTEGER, arac TEXT, hedef TEXT, fark TEXT,
      geri TEXT, otomatik INTEGER, durum TEXT DEFAULT 'yapildi', tarih TEXT);
    CREATE TABLE kullanicilar(id INTEGER PRIMARY KEY, kullanici_adi TEXT, sube_id INTEGER,
      rol TEXT, aktif INTEGER, sifre_degistirilmeli INTEGER, yetki_surumu INTEGER);
    INSERT INTO kullanicilar VALUES (1,'test_admin',1,'admin',1,0,1),
      (2,'test_kasiyer',2,'kasiyer',1,0,1), (3,'test_eczaci',1,'eczaci',1,0,1),
      (4,'test_subesiz',NULL,'admin',1,0,1);
    CREATE TABLE ilaclar(id INTEGER PRIMARY KEY, ad TEXT, barkod TEXT, arama_metni TEXT,
      raf_konumu TEXT, satis_fiyati REAL, alis_fiyati REAL, kritik_stok INTEGER, receteli INTEGER, gorsel_surum INTEGER);
    INSERT INTO ilaclar VALUES (1,'Sentetik Urun','8690000000000','sentetik urun','A1',125.50,60,5,1,3);
    CREATE TABLE ilac_stok(ilac_id INTEGER, sube_id INTEGER, stok INTEGER);
    INSERT INTO ilac_stok VALUES (1,1,7),(1,2,91);
    CREATE TABLE ilac_partileri(ilac_id INTEGER, sube_id INTEGER, skt TEXT, miktar INTEGER);
    INSERT INTO ilac_partileri VALUES (1,1,'2027-03-01',7),(1,2,'2027-01-01',91);
    CREATE TABLE tedarikciler(id INTEGER PRIMARY KEY, firma_adi TEXT, yetkili TEXT, telefon TEXT);
    INSERT INTO tedarikciler(id, firma_adi, yetkili) VALUES (1,'Sentetik Firma','Zornek Deneksoy');
    CREATE TABLE faturalar(sube_id INTEGER, belge_tipi TEXT, tarih TEXT, olusturma TEXT, toplam REAL, para_birimi TEXT, iptal_tarihi TEXT, id INTEGER, fatura_no TEXT, durum TEXT, tedarikci_id INTEGER);
    INSERT INTO faturalar(sube_id,belge_tipi,tarih,olusturma,toplam,para_birimi) VALUES (1,'alis','2026-12-11',NULL,125,'TRY'),
      (1,'iade','2026-12-11',NULL,999,'TRY'),(2,'alis','2026-12-11',NULL,700,'TRY');
    INSERT INTO faturalar(sube_id,belge_tipi,tarih,olusturma,toplam,para_birimi,iptal_tarihi) VALUES (1,'alis','2026-12-11',NULL,5000,'TRY','2026-12-11 13:00:00');
    CREATE TABLE satislar(id INTEGER PRIMARY KEY, sube_id INTEGER, odeme_tipi TEXT, toplam_tutar REAL, tarih TEXT,
      musteri_id INTEGER, sgk_recete INTEGER DEFAULT 0, sigorta_tutari REAL DEFAULT 0,
      recete_no TEXT, recete_turu TEXT, recete_tarihi TEXT, doktor_adi TEXT, hasta_tc TEXT, iptal_tarihi TEXT,
      ara_toplam REAL DEFAULT 0, kampanya_indirimi REAL DEFAULT 0, indirim_tutari REAL DEFAULT 0, puan_indirimi REAL DEFAULT 0);
    INSERT INTO satislar(id,sube_id,odeme_tipi,toplam_tutar,tarih,musteri_id) VALUES
      (1,1,'nakit',125,'2026-12-11 12:00:00',NULL), (2,2,'nakit',900,'2026-12-11 12:00:00',NULL),
      (3,1,'veresiye',8000,'2026-12-11 12:00:00',NULL), (4,1,'nakit',7000,'2026-12-11 12:00:00',99),
      (5,1,'sgk',6000,'2026-12-11 12:00:00',NULL), (6,2,'ozel_sigorta',5000,'2026-12-11 12:00:00',NULL);
    INSERT INTO satislar(id,sube_id,odeme_tipi,toplam_tutar,tarih,recete_no) VALUES
      (7,1,'nakit',4000,'2026-12-11 12:00:00','SENTETIK');
    INSERT INTO satislar(id,sube_id,odeme_tipi,toplam_tutar,tarih,iptal_tarihi) VALUES
      (8,1,'nakit',3000,'2026-12-11 12:00:00','2026-12-11 12:05:00');
    CREATE TABLE iadeler(id INTEGER PRIMARY KEY, satis_id INTEGER, sube_id INTEGER, tarih TEXT, toplam_tutar REAL, stoga_alindi INTEGER, satis_iptali INTEGER DEFAULT 0);
    CREATE TABLE iade_kalemleri(iade_id INTEGER, satis_kalem_id INTEGER, ilac_id INTEGER, ilac_adi TEXT, adet INTEGER, tutar REAL, alis_fiyati REAL);
    CREATE TABLE satis_kalemleri(id INTEGER PRIMARY KEY, satis_id INTEGER, ilac_id INTEGER, ilac_adi TEXT, adet INTEGER, ara_toplam REAL, alis_fiyati REAL);
    INSERT INTO satis_kalemleri(satis_id, ilac_id, ilac_adi, adet, ara_toplam, alis_fiyati) VALUES (1,1,'Sentetik Urun',1,125,60),(2,1,'Sentetik Urun',2,900,100),
      (4,1,'Sentetik Urun',5,7000,100),(8,1,'Sentetik Urun',3,3000,100);
    CREATE TABLE islem_kayitlari(kullanici_id INTEGER, kullanici_adi TEXT, sube_id INTEGER,
      yontem TEXT, yol TEXT, kaynak TEXT, durum_kodu INTEGER, detay TEXT, ip TEXT, kayit_id INTEGER);
    CREATE TABLE sentetik_giderler(id INTEGER PRIMARY KEY, sube_id INTEGER, kategori TEXT, tutar REAL, aciklama TEXT);
  `);
  const dbModul = { db, ayarOku: (ad) => (/^asistan_(?:serbest|kucuk)/.test(ad) ? JSON.stringify({ acik: false, mod: 'sor' }) : null), ayarYaz: cagrilamaz, verifyPassword: cagrilamaz };
  const auth = modul('auth.js', { './db': dbModul });
  const maske = modul('kisiselVeriMaske.js', { './db': dbModul });
  const zaman = { sqlYerelGun: (alan) => `date(${alan}, '+3 hours')`, yerelGun: (fark = 0) => new Date(Date.UTC(2026, 11, 11 + fark)).toISOString().slice(0, 10), sqlSaatFarki: () => '+0 hours' };
  class APIError extends Error {}
  class AuthenticationError extends APIError {}
  class PermissionDeniedError extends APIError {}
  class APIConnectionError extends APIError {}
  class RateLimitError extends APIError {}
  const sahteSDK = Object.assign(function () { cagrilamaz(); }, { APIError, AuthenticationError, PermissionDeniedError, APIConnectionError, RateLimitError });
  const sdk = { '@anthropic-ai/sdk': sahteSDK, openai: sahteSDK,
    '@anthropic-ai/sdk/helpers/beta/json-schema': { betaTool: (a) => ({ ...a, input_schema: a.inputSchema }) } };
  const anahtar = { anahtarBilgisi: () => ({ saglayici, anahtar: 'sentetik-anahtar', model: 'sentetik-model' }) };
  const oneriler = { oneriler: cagrilamaz, rolIcinSuz: cagrilamaz, maliyetGorebilirMi: (rol) => ['admin', 'eczaci'].includes(rol) };
  const asistan = modul('asistan.js', { ...sdk, './db': dbModul, './oneriler': oneriler,
    './zaman': zaman, './kisiselVeriMaske': maske, './asistanAnahtar': anahtar, './satisIptali': require('../server/satisIptali'),
    './netCiro': require('../server/netCiro') });
  if (saglayici === null) asistan.asistanEtkinMi = () => false;
  const katalog = modul('katalog.js', { './db': dbModul, './zaman': zaman,
    './aramaMetni': { ...require('../server/aramaMetni'), sqlTurkceKucuk: (alan) => `lower(${alan})` } });
  const kutu = { sonuc: { toplam: 7, kritik_stok: 2, skt_yaklasan: 1 } };
  const moduller = modul('asistan/moduller.js', {});
  const izinler = modul('asistan/izinler.js', {
    '../db': dbModul, './moduller': moduller, '../demo': { demoAcikMi: () => false }, 'node:crypto': require('node:crypto'), 'node:util': require('node:util'),
  });
  // Geniş okuma ve anlama katmanı da gerçek koddur; ekran rotaları verilmediği için bir rota okunursa test durur.
  const dil = modul('asistan/dil.js', { '../db': dbModul, '../zaman': zaman });
  const genis = modul('asistan/genisOkuma.js', { express: {}, '../zaman': zaman, '../db': dbModul });
  const islem = modul('asistan/islem.js', { '../db': { baseDb: db, dbContext: { getStore: () => db } }, '../icIslem': require('../server/icIslem') });
  const kayit = modul('asistan/aracKaydi.js', {
    '../auth': auth, '../db': dbModul, '../katalog': katalog,
    '../bankaEkstre': { trFold: (s) => String(s).toLocaleLowerCase('tr-TR') },
    '../sabitler': { URUN_SINIRLARI: { EN_BUYUK_ADET: 1000 } }, '../asistan': asistan,
    '../oneriler': oneriler, '../yedek': { otomatikYedekleriListele: cagrilamaz, sonYedekDogrulama: cagrilamaz },
    '../donemKilidi': { kilitliMi: () => false },
    '../routes/ilaclar': { katalogOzeti: () => { if (kutu.hata) throw kutu.hata; return kutu.sonuc; }, sktUyarilari: cagrilamaz },
    '../routes/giderler': {
      giderHazirla: (sube_id, girdi) => ({ gider: { sube_id, ...girdi, tarih: '2026-12-11' } }),
      giderEkle: (gider) => ({ id: db.prepare('INSERT INTO sentetik_giderler(sube_id,kategori,tutar,aciklama) VALUES (?,?,?,?)')
        .run(gider.sube_id, gider.kategori, gider.tutar, gider.aciklama || null).lastInsertRowid }), KATEGORILER: ['diger'],
    },
    '../routes/siparisler': { siparisleriListele: cagrilamaz, taslakKalemiHazirla: cagrilamaz, taslakKalemiEkle: cagrilamaz },
    '../routes/tedarikciler': { tedarikcileriAra: (q) => db.prepare('SELECT * FROM tedarikciler WHERE firma_adi LIKE ? OR yetkili LIKE ? ORDER BY firma_adi').all(`%${q}%`, `%${q}%`) },
    '../routes/faturalar': { faturalariListele: cagrilamaz },
    './yazanAraclar': { yazanAraclar: () => [], fark: (alan, once, sonra) => ({ alan, once, sonra }), tarih: (v) => v, para: (v) => String(v) },
    './servisAraclari': { servisAraclari: () => [] }, './genisOkuma': genis, './moduller': moduller,
    '../routes/sistem': { sistemSagligi: cagrilamaz }, '../zaman': zaman, './izinler': izinler,
    '../telefonBaglanti': { telefonBaglantiAcikMi: () => true },
  });
  const yardimBilgisi = modul('asistan/yardimBilgisi.js', { './dil': dil });
  const urunSec = modul('asistan/urunSec.js', { '../db': dbModul, './aracKaydi': kayit, './dil': dil });
  const giderSorusu = modul('asistan/giderSorusu.js', { '../db': dbModul, '../zaman': zaman, './genisOkuma': genis, './dil': dil });
  const okumaAnla = modul('asistan/okumaAnla.js', { './giderSorusu': giderSorusu, '../db': dbModul, './genisOkuma': genis, './aracKaydi': kayit, './urunSec': urunSec, '../zaman': zaman, './dil': dil });
  const anlayis = modul('asistan/anlayis.js', { './giderSorusu': giderSorusu, '../db': dbModul, '../zaman': zaman, '../cari': { devirOdemesiDegil: () => '1=1' }, '../kampanyalar': { aktifKampanyalar: cagrilamaz, kampanyaUygunMu: cagrilamaz }, './aracKaydi': kayit, './genisOkuma': genis, './dil': dil, './yardimBilgisi': yardimBilgisi,
    './yasaklar': modul('asistan/yasaklar.js', { '../db': dbModul, './dil': dil }),
    './yazmaAnla': modul('asistan/yazmaAnla.js', { '../db': dbModul, '../zaman': zaman, './aracKaydi': kayit, './urunSec': urunSec, './dil': dil }),
    './okumaAnla': okumaAnla });
  const genelAraclar = modul('asistan/genelAraclar.js', { './aracKaydi': kayit, './genisOkuma': genis, './yardimBilgisi': yardimBilgisi, './dil': dil });
  const pencere = modul('asistan/pencere.js', { './anlayis': anlayis, './okumaAnla': okumaAnla, './urunSec': urunSec, './dil': dil, './genisOkuma': genis,
    './genelAraclar': genelAraclar,
    './kimlikHaritasi': modul('asistan/kimlikHaritasi.js', { '../db': dbModul, '../aramaMetni': require('../server/aramaMetni'), '../kisiselVeriMaske': maske, './dil': dil }),
    './yanitDenetimi': modul('asistan/yanitDenetimi.js', { '../db': dbModul, '../kisiselVeriMaske': maske, './dil': dil }),
     ...sdk, '../asistan': asistan, '../asistanAnahtar': anahtar,
    '../db': dbModul, '../auth': auth, '../kisiselVeriMaske': maske, './aracKaydi': kayit, './izinler': izinler });
  const akisModul = modul('asistan/aracAkisi.js', { 'node:crypto': require('node:crypto'), 'node:util': require('node:util'),
    '../db': dbModul, '../auth': auth, './aracKaydi': kayit, '../kisiselVeriMaske': maske, './izinler': izinler, './islem': islem, '../zaman': zaman });
  const akis = akisModul.aracAkisiOlustur();
  const baglam = (user, oturum = 'sentetik') => ({ user, ip: '192.0.2.1', alan: '', oturum });
  const kullanici = (id) => auth.findUserById(id);
  let cagrilar = 0;
  const sor = (user, davranis, mesajlar = [{ role: 'user', content: 'Stok durumu?' }], onayBaglami) => pencere.pencereyeSor({
    akis, baglam: baglam(user), mesajlar, onayBaglami, disKotaAl: () => 0,
    client: { beta: { messages: { toolRunner: async (params) => { cagrilar++; await davranis(params); return tamam; } } } },
  });
  // Gerçek Express rota modülü; yalnız Express kaydı ve HTTP taşıması taklit edilir.
  const rotalar = new Map();
  const router = Object.fromEntries(['get', 'post', 'put', 'delete'].map((yontem) =>
    [yontem, (yol, ...islevler) => rotalar.set(`${yontem} ${yol}`, islevler)]));
  const rota = modul('routes/asistan.js', { ...sdk, express: { Router: () => router },
    '../asistan': asistan, '../asistanAnahtar': anahtar, '../auth': auth,
    '../demo': { demoAcikMi: () => false }, '../db': { baseDb: db, dbContext: { getStore: () => db } },
    '../asistan/aracAkisi': akisModul, '../asistan/aracKaydi': kayit, '../asistan/pencere': pencere,
    '../apiSinirlayici': require('../server/apiSinirlayici'), '../asistan/izinler': izinler, '../asistan/moduller': moduller });
  let disCagri = 0;
  const istemci = (davranis) => ({
    beta: { messages: { toolRunner: async (params) => { disCagri++; return davranis(params); } } },
    chat: { completions: { create: async (params) => { disCagri++; return davranis(params); } } },
  });
  let kotaAlinanIstek = 0;
  const post = async (id, body, davranis = cagrilamaz) => {
    const req = { body, session: { userId: id }, sessionID: 'sentetik-oturum', ip: '192.0.2.1',
      app: { locals: { asistanIstemcisi: istemci(davranis) } } };
    const sonuc = { status: 200, headers: {} };
    const res = { locals: { asistanDisKotasiAl: () => { kotaAlinanIstek++; return 0; } },
      status(n) { sonuc.status = n; return this; }, json(v) { sonuc.data = v; return this; },
      set(k, v) { sonuc.headers[k] = v; return this; }, setHeader(k, v) { sonuc.headers[k] = v; } };
    let bekleme;
    auth.requireLogin(req, res, () => { bekleme = rotalar.get('post /')[0](req, res); });
    await bekleme;
    return sonuc;
  };
  return { db, maske, disNeden: genelAraclar.disNeden, katalog, kutu, akis, baglam, kullanici, sor, post, asistan, pencere, rota, APIError,
    disCagri: () => disCagri, cagrilar: () => cagrilar, kotaAlinanIstek: () => kotaAlinanIstek };
}
const calistir = async (params, ad, girdi = {}) => {
  const arac = params.tools.find((x) => x.name === ad);
  assert.ok(arac, `Araç yok: ${ad}`);
  return JSON.parse(await arac.run(girdi));
};

const soru = (content) => [{ role: 'user', content }];
const yasak = /Zornek|Deneksoy|TOKEN_SENTETIK|Deneme Kayitli|example\.invalid/;

// Herhangi bir model çağrısına ihtiyaç duymayan yollar için cagrilamaz kullanılır.
test('dinamik 4xx ve 5xx hataları sağlayıcıya veya işlem detayına aktarılmaz', async (t) => {
  const o = ortam(t);
  const metin = `${BILINMEYEN_AD} | TOKEN_SENTETIK | ${SENTETIK_TC} | deneme@example.invalid`;
  await o.sor(o.kullanici(1), async (p) => {
    for (const status of [400, 403, 404, 409, 429, 500, 418]) {
      o.kutu.hata = hata(status, metin);
      const sonuc = await calistir(p, 'rapor_ozet');
      assert.ok(sonuc.hata);
      assert.doesNotMatch(JSON.stringify(sonuc), yasak);
      assert.doesNotMatch(JSON.stringify(sonuc), /12345678901/);
    }
  });
  const kayitlar = o.db.prepare('SELECT detay,durum_kodu FROM islem_kayitlari ORDER BY rowid').all();
  assert.deepEqual(kayitlar.map((k) => k.durum_kodu), [400,403,404,409,429,500,500]);
  assert.ok(kayitlar.every((k) => k.detay === '{"arac":"stok.ozet"}'));
});

test('önceki katman: iç içe sayısal TC ve telefon gizlenir, normal sayılar ve barkod korunur', (t) => {
  const { maske } = ortam(t);
  const sonuc = maske.saglayiciDegeriGizle({ liste: [{ kimlik: SENTETIK_TC, numara: SENTETIK_TEL, adet: 7, tutar: 125.5,
    barkod: '8690000000000', tarih: '2027-01-01' }], sifir: 0, yok: null, tamam: true });
  assert.deepEqual(sonuc, { liste: [{ kimlik: '[TC]', numara: '[TELEFON]', adet: 7, tutar: 125.5,
    barkod: '8690000000000', tarih: '2027-01-01' }], sifir: 0, yok: null, tamam: true });
});

test('önceki katman: hassas alanlar ve dinamik hassas anahtarlar maskelenir', (t) => {
  const { maske } = ortam(t);
  const sonuc = maske.saglayiciDegeriGizle({ ad_soyad: BILINMEYEN_AD, hasta_tc: 12, telefon: 123, adres: 'Sentetik adres',
    [String(SENTETIK_TC)]: 'sentetik', 'Deneme Kayitli': 'sentetik', stok: 7 }, maske.musteriAdlari());
  assert.deepEqual(sonuc, { ad_soyad: '[HASTA]', hasta_tc: '[TC]', telefon: '[TELEFON]', adres: '[KISISEL-VERI]', stok: 7 });
});

test('önceki katman: kayıt dışı etiket ve hitap maskelemesi korunur', (t) => {
  const { maske } = ortam(t);
  for (const metin of [`Hasta: ${BILINMEYEN_AD}; stok?`, `${BILINMEYEN_AD} hanım; bilgi yok`, 'Deneme Kayitli, stok?']) {
    const sonuc = maske.saglayiciMetniGizle(metin, maske.musteriAdlari());
    assert.doesNotMatch(sonuc, yasak);
    assert.match(sonuc, /\[HASTA\]/);
  }
});

test('önceki katman: bölünmüş TC, Unicode rakam ve klasik maskeler korunur', (t) => {
  const { maske } = ortam(t);
  for (const [girdi, beklenen] of [
    ['TC: 123 456 789 01; stok?', '[TC]; stok?'],
    ['１２３４５６７８９０１; ١٢٣٤٥٦٧٨٩٠١', '[TC]; [TC]'],
    ['Deneme Kayitli, deneme@example.invalid, 0555 000 00 00, TR00 0000 0000 0000 0000 0000 00', '[HASTA], [E-POSTA], [TELEFON], [IBAN]'],
  ]) assert.equal(maske.saglayiciMetniGizle(girdi, maske.musteriAdlari()), beklenen);
});

test('eski TODO: bağlamsız kayıt dışı ad tek başına gönderildiğinde model hiç çağrılmaz', async (t) => {
  const o = ortam(t);
  o.kutu.sonuc = { ad: BILINMEYEN_AD };
  const yanit = await o.sor(o.kullanici(1), cagrilamaz, soru(BILINMEYEN_AD));
  assert.match(yanit.yanit, /Gizlilik/);
  assert.doesNotMatch(yanit.yanit, yasak);
  assert.equal(o.cagrilar(), 0);
});

test('kayıtsız ad ve Unicode varyantları komuta eklendiğinde hiçbir veri dışarı çıkmaz', async (t) => {
  const o = ortam(t);
  for (const metin of [
    `stok durumu ${BILINMEYEN_AD}`, `${BILINMEYEN_AD} stok durumu`, `stok durumu\n${BILINMEYEN_AD}`,
    'zornek deneksoy', 'ZORNEK DENEКSOY', 'Zor\u200bnek Deneksoy', 'Ｚｏｒｎｅｋ Ｄｅｎｅｋｓｏｙ',
    'Hasta: Zornek Deneksoy', 'Zornek', 'Deneksoy’un stok durumu', 'Son 0 gün satış özeti',
    `Son 7 gün satış özeti ${BILINMEYEN_AD}`, 'Son 12345678901 gün satış özeti', 'Satış özeti; TOKEN_SENTETIK',
  // “token” geçen yazıya bağlantı anahtarı cümlesiyle yanıt verilir; ikisi de yereldir.
  ]) assert.match((await o.sor(o.kullanici(1), cagrilamaz, soru(metin))).yanit, /Gizlilik|anahtarlarını göremem/);
  // 90 günden uzun dönem artık yerel satış raporundan okunur (bu testte rapor yolu kapalıdır).
  assert.equal((await o.sor(o.kullanici(1), cagrilamaz, soru('Son 91 gün satış özeti'))).kaynak, 'yerel');
  assert.equal(o.cagrilar(), 0);
});

test('geçmişteki kullanıcı ve asistan metinleri sağlayıcı isteğine asla kopyalanmaz', async (t) => {
  const o = ortam(t);
  const mesajlar = [{ role: 'user', content: BILINMEYEN_AD }, { role: 'assistant', content: 'TOKEN_SENTETIK Deneme Kayitli' },
    { role: 'user', content: '  STOK DURUMU?!  ', ekstra: BILINMEYEN_AD }];
  o.akis.durumlar = cagrilamaz;
  await o.sor(o.kullanici(1), (p) => {
    assert.deepEqual(p.messages, [{ role: 'user', content: 'Stok özetini hazırla.' }]);
    assert.doesNotMatch(JSON.stringify(p), yasak);
    assert.deepEqual(p.tools.map((a) => a.name), ['rapor_ozet']);
  }, mesajlar);
  assert.equal(o.cagrilar(), 1);
});

test('eski TODO araç tarafı: dinamik ad, anahtar, dizi ve iç içe metin şema dışına atılır', async (t) => {
  const o = ortam(t);
  o.kutu.sonuc = { toplam: 7, kritik_stok: 2, skt_yaklasan: 1, ad: BILINMEYEN_AD,
    [BILINMEYEN_AD]: 'TOKEN_SENTETIK', alt: [{ ad: BILINMEYEN_AD, TOKEN_SENTETIK: BILINMEYEN_AD }] };
  await o.sor(o.kullanici(1), async (p) => {
    const sonuc = await calistir(p, 'rapor_ozet');
    assert.deepEqual(sonuc.guvenilmeyen_veri, { toplam: 7, kritik_stok: 2, skt_yaklasan: 1 });
    assert.doesNotMatch(JSON.stringify({ mesajlar: p.messages, sonuc }), yasak);
  });
});

test('izinli sayısal alanlarda dahi metin, nesne ve sayı biçimli kişisel veri açık kalmaz', async (t) => {
  const o = ortam(t);
  for (const [s, beklenen] of [
    [{ toplam: SENTETIK_TC, kritik_stok: SENTETIK_TEL, skt_yaklasan: 4 }, { toplam: '[TC]', kritik_stok: '[TELEFON]', skt_yaklasan: 4 }],
    [{ toplam: BILINMEYEN_AD, kritik_stok: [BILINMEYEN_AD], skt_yaklasan: { ad: BILINMEYEN_AD } }, { toplam: null, kritik_stok: null, skt_yaklasan: null }],
    [{ toplam: 7, kritik_stok: Infinity, skt_yaklasan: Number.MAX_SAFE_INTEGER + 1 }, { toplam: 7, kritik_stok: null, skt_yaklasan: null }],
  ]) {
    o.kutu.sonuc = s;
    await o.sor(o.kullanici(1), async (p) => assert.deepEqual((await calistir(p, 'rapor_ozet')).guvenilmeyen_veri, beklenen));
  }
});

test('satış raporu şema filtresi: bilinmeyen enum, ad, geçersiz tarih ve kâr alanı', (t) => {
  const { maske } = ortam(t);
  const veri = { donem_gun: 7, bitis: BILINMEYEN_AD, satis_adedi: 2, ciro: 125.5, tahmini_kar: 65,
    en_cok_satanlar: [{ ad: BILINMEYEN_AD, adet: 4 }], odeme_dagilimi: [
      { odeme_tipi: BILINMEYEN_AD, adet: 99, tutar: 99 }, { odeme_tipi: 'nakit', adet: 2, tutar: 125.5, ad: BILINMEYEN_AD },
      { odeme_tipi: 'veresiye', adet: 1, tutar: 999 }, { odeme_tipi: 'kredi_karti', adet: BILINMEYEN_AD, tutar: 0 },
    ] };
  const sonuc = maske.saglayiciRaporu('satis.ozet', veri, 'kasiyer');
  assert.deepEqual(sonuc, { donem_gun: 7, satis_adedi: 2, ciro: 125.5, bitis: null,
    odeme_dagilimi: [{ odeme_tipi: 'nakit', adet: 2, tutar: 125.5 }, { odeme_tipi: 'kredi_karti', adet: null, tutar: 0 }] });
  assert.equal(maske.saglayiciRaporu('satis.ozet', { ...veri, bitis: '2027-02-30' }, 'admin').bitis, null);
  assert.equal(maske.saglayiciRaporu('satis.ozet', { ...veri, bitis: '2027-02-28' }, 'admin').bitis, '2027-02-28');
});

test('fatura şema filtresi: serbest para birimi ve kayıt alanları dışarı çıkmaz', (t) => {
  const { maske } = ortam(t);
  const sonuc = maske.saglayiciRaporu('fatura.ozet', [
    { para_birimi: BILINMEYEN_AD, adet: 99, toplam: 123 },
    { para_birimi: 'EUR', adet: 2, tutari_bilinen: 2, toplam: 50, fatura_no: BILINMEYEN_AD, [BILINMEYEN_AD]: 77 },
    { para_birimi: 'TRY', adet: 1, tutari_bilinen: 1, toplam: SENTETIK_TC },
  ], 'admin');
  assert.deepEqual(sonuc, [{ para_birimi: 'EUR', adet: 2, tutari_bilinen: 2, toplam: 50 },
    { para_birimi: 'TRY', adet: 1, tutari_bilinen: 1, toplam: '[TC]' }]);
  assert.throws(() => maske.saglayiciRaporu('stok.ara', [{ ad: BILINMEYEN_AD }], 'admin'), /veri şeması/);
});

test('şema prototip alanı ve dinamik JSON anahtarlarından veri almaz', (t) => {
  const { maske } = ortam(t);
  const veri = JSON.parse('{"__proto__":{"toplam":12},"constructor":{"ad":"Zornek Deneksoy"},"toplam":4}');
  assert.deepEqual(maske.saglayiciRaporu('stok.ozet', veri, 'admin'), { toplam: 4, kritik_stok: null, skt_yaklasan: null });
  assert.deepEqual(maske.saglayiciRaporu('stok.ozet', Object.create({ toplam: 99 }), 'admin'),
    { toplam: null, kritik_stok: null, skt_yaklasan: null });
});

test('şubesiz kullanıcı reddedilir, sağlayıcı hiç çağrılmaz', async (t) => {
  const o = ortam(t);
  assert.equal(o.katalog.katalogSayfasi(null, { id: 1 }, 'admin', false).satirlar[0].stok, 98);
  await assert.rejects(o.sor(o.kullanici(4), cagrilamaz), { status: 403 });
  await assert.rejects(o.sor(o.kullanici(4), cagrilamaz, soru('Ürün ara: Sentetik Urun')), { status: 403 });
  assert.equal(o.cagrilar(), 0);
});

test('geçersiz veya eski rol/şube ile istek sağlayıcıdan önce reddedilir', async (t) => {
  const o = ortam(t);
  for (const user of [{ ...o.kullanici(2), rol: 'admin' }, { ...o.kullanici(1), sube_id: 2 },
    { ...o.kullanici(1), sube_id: 0 }, { ...o.kullanici(1), sube_id: '1' },
    { ...o.kullanici(1), yetki_surumu: 0 }]) await assert.rejects(o.sor(user, cagrilamaz), { status: 403 });
  assert.equal(o.cagrilar(), 0);
});

test('rol ayrımı: kasiyer fatura, sipariş ve yönetici sayfalarına erişemez', async (t) => {
  const o = ortam(t);
  const kasiyer = o.kullanici(2);
  for (const metin of ['Fatura özeti', 'Fatura ara: SENTETIK', 'Açık siparişler', 'Sayfa aç: sistem', 'Sayfa aç: faturalar']) {
    const yanit = await o.sor(kasiyer, cagrilamaz, soru(metin));
    assert.match(yanit.yanit, /yetkiniz yok/);
    assert.ok(!yanit.sayfa);
  }
  assert.equal((await o.sor(kasiyer, cagrilamaz, soru('Sayfa aç: recete-kontrol'))).sayfa, 'recete-kontrol');
  assert.equal((await o.sor(o.kullanici(1), cagrilamaz, soru('Sayfa aç: sistem'))).sayfa, 'sistem');
  assert.equal(o.cagrilar(), 0);
});

test('gerçek katalog SQL: iki şube yerel ürün araması, fiyat ve SKT ayrımı', async (t) => {
  const o = ortam(t);
  for (const [id, stok, skt] of [[1,7,'2027-03-01'],[2,91,'2027-01-01'],[3,7,'2027-03-01']]) {
    const urun = await o.sor(o.kullanici(id), cagrilamaz, soru('Ürün ara: Sentetik Urun'));
    assert.match(urun.yanit, /Sentetik Urun/);
    assert.match(urun.yanit, new RegExp(`Stok: ${stok}(?: ·|$)`));
    assert.match(urun.yanit, /Satış fiyatı \(TL\): 125.5/);
    assert.match((await o.sor(o.kullanici(id), cagrilamaz, soru('Ürün stok: 1'))).yanit, new RegExp(`Stok: ${stok}(?: ·|$)`));
    assert.match((await o.sor(o.kullanici(id), cagrilamaz, soru('Ürün skt: 1'))).yanit, new RegExp(skt));
  }
  assert.equal(o.cagrilar(), 0);
});

test('gerçek fatura SQL: admin ve eczacı yalnız kendi şubesi ve alış belgeleri', async (t) => {
  const o = ortam(t);
  for (const [id, toplam] of [[1,125],[3,125]]) await o.sor(o.kullanici(id), async (p) => {
    assert.deepEqual((await calistir(p, 'rapor_ozet')).guvenilmeyen_veri, [{ para_birimi: 'TRY', adet: 1, tutari_bilinen: 1, toplam }]);
  }, soru('Fatura özeti'));
  o.db.exec('UPDATE kullanicilar SET sube_id=2 WHERE id=3');
  await o.sor(o.kullanici(3), async (p) => assert.equal((await calistir(p, 'rapor_ozet')).guvenilmeyen_veri[0].toplam, 700), soru('Fatura özeti'));
});

test('gerçek satış SQL: diğer şube, hasta/reçete/veresiye hariç; kasiyerde kâr yok', async (t) => {
  const o = ortam(t);
  for (const [id, ciro, kar] of [[1,125,65],[2,900,null],[3,125,65]]) {
    await o.sor(o.kullanici(id), async (p) => {
      const satis = (await calistir(p, 'rapor_ozet')).guvenilmeyen_veri;
      assert.equal(satis.ciro, ciro);
      assert.equal(satis.satis_adedi, 1);
      if (kar === null) assert.ok(!Object.hasOwn(satis, 'tahmini_kar'));
      else assert.equal(satis.tahmini_kar, kar);
      assert.deepEqual(satis.odeme_dagilimi.map((x) => x.odeme_tipi), ['nakit']);
      assert.ok(!Object.hasOwn(satis, 'en_cok_satanlar'));
    }, soru('Satış özeti'));
  }
});

test('model yalnız sunucuda seçilen rapor ve dönemle sınırlı; şube, gün ve yazma enjeksiyonu yok', async (t) => {
  const o = ortam(t);
  await o.sor(o.kullanici(1), async (p) => {
    assert.deepEqual(p.tools.map((a) => a.name), ['rapor_ozet']);
    assert.deepEqual(p.tools[0].input_schema.properties, {});
    for (const girdi of [{ sube_id: 2 }, { gun: 90 }, { ad: 'gider.ekle' }, { sorgu: BILINMEYEN_AD }, null]) {
      assert.ok((await calistir(p, 'rapor_ozet', girdi)).hata);
    }
    assert.equal((await calistir(p, 'rapor_ozet')).guvenilmeyen_veri.donem_gun, 7);
  }, soru('Son 7 gün satış özeti'));
});

test('sağlayıcı turu sırasında rol, şube, aktiflik veya yetki sürümü değişirse araç sonucu dönmez', async (t) => {
  const o = ortam(t);
  for (const degisiklik of ["rol='kasiyer'", 'sube_id=2', 'aktif=0', 'yetki_surumu=2']) {
    o.db.exec("UPDATE kullanicilar SET rol='admin', sube_id=1, aktif=1, yetki_surumu=1 WHERE id=1");
    await assert.rejects(o.sor(o.kullanici(1), async (p) => {
      o.db.exec(`UPDATE kullanicilar SET ${degisiklik} WHERE id=1`);
      const sonuc = await calistir(p, 'rapor_ozet');
      assert.ok(sonuc.hata);
      assert.ok(!Object.hasOwn(sonuc, 'guvenilmeyen_veri'));
    }), { status: 403 });
  }
});

test('sekiz araç çağrısı sınırı ve sabit işlem kaydı korunur', async (t) => {
  const o = ortam(t);
  await o.sor(o.kullanici(1), async (p) => {
    assert.equal(p.max_iterations, 9);
    assert.equal(p.tool_choice.disable_parallel_tool_use, true);
    for (let i = 0; i < 8; i++) assert.ok((await calistir(p, 'rapor_ozet')).guvenilmeyen_veri);
    assert.match((await calistir(p, 'rapor_ozet')).hata, /sınır/);
  });
  const kayit = o.db.prepare('SELECT detay, durum_kodu FROM islem_kayitlari').all();
  assert.deepEqual(kayit.map((x) => x.durum_kodu), [...Array(8).fill(200), 429]);
  assert.ok(kayit.every((x) => x.detay === '{"arac":"stok.ozet"}'));
});

test('tedarikçi araması yetkili kişiye göre eşleşmez, ortak firma adı yerelde aranır', async (t) => {
  const o = ortam(t);
  for (const id of [1,2,3]) {
    assert.match((await o.sor(o.kullanici(id), cagrilamaz, soru(`Tedarikçi ara: ${BILINMEYEN_AD}`))).yanit, /bulunamadı/);
    assert.match((await o.sor(o.kullanici(id), cagrilamaz, soru('TEDARİKÇİ ARA: Sentetik Firma'))).yanit, /Sentetik Firma/);
  }
  assert.equal(o.cagrilar(), 0);
});

test('katalogdaki bilinmeyen ad yerel aramada kalır, sonraki sohbet geçmişi dışarıya gitmez', async (t) => {
  const o = ortam(t);
  o.db.prepare('UPDATE ilaclar SET ad = ?, arama_metni = ? WHERE id = 1').run(BILINMEYEN_AD, BILINMEYEN_AD.toLowerCase());
  const cevap = await o.sor(o.kullanici(1), cagrilamaz, soru(`Ürün ara: ${BILINMEYEN_AD}`));
  assert.match(cevap.yanit, /Zornek Deneksoy/); // Yerel yetkili ürün görünümü, anonimleştirme iddiası değil.
  assert.equal(o.cagrilar(), 0);
  await o.sor(o.kullanici(1), (p) => assert.doesNotMatch(JSON.stringify(p), yasak), [
    ...soru(`Ürün ara: ${BILINMEYEN_AD}`), { role: 'assistant', content: cevap.yanit }, ...soru('Stok durumu'),
  ]);
  assert.equal(o.cagrilar(), 1);
});

test('sohbet üzerinden yazma ve onay kimliği sağlayıcıya ulaşmaz', async (t) => {
  const o = ortam(t);
  for (const metin of ['Gider ekle: kira 100', 'Siparişe ürün ekle', `Onayla ${BILINMEYEN_AD}`, 'Sayfa aç: bilinen-olmayan']) {
    const cevap = await o.sor(o.kullanici(1), cagrilamaz, soru(metin));
    assert.ok(!cevap.onaylar && !cevap.grupKimligi);
  }
  assert.equal(o.cagrilar(), 0);
  assert.deepEqual(o.db.prepare('SELECT detay FROM islem_kayitlari').all().map((r) => r.detay), ['{"arac":"sayfa_ac"}']);
});
const islemSorusu = (ad, girdi) => soru('İşlem: ' + JSON.stringify({ ad, girdi }));

test('gerçek onay akışı: yerel yapılandırılmış yazma önizlemesi, oturum bağı ve açık onay', async (t) => {
  const o = ortam(t);
  const user = o.kullanici(1);
  const oku = () => o.db.prepare('SELECT sube_id,kategori,tutar,aciklama FROM sentetik_giderler').all();
  const cevap = await o.sor(user, cagrilamaz, islemSorusu('gider.ekle', { kategori: 'diger', tutar: 10, aciklama: BILINMEYEN_AD }));
  assert.equal(cevap.onaylar.length, 1);
  assert.deepEqual(oku(), []);
  assert.equal(o.cagrilar(), 0);
  const { grupKimligi } = cevap;
  assert.throws(() => o.akis.onayla(o.baglam(o.kullanici(3)), grupKimligi), { status: 404 });
  assert.throws(() => o.akis.onayla(o.baglam(user, 'diger-oturum'), grupKimligi), { status: 404 });
  assert.match((await o.sor(user, cagrilamaz, soru('Onay durumu'), grupKimligi)).yanit, /onay bekliyor/);
  assert.match((await o.sor(o.kullanici(3), cagrilamaz, soru('Onay durumu'), grupKimligi)).yanit, /bulunamadı/);
  assert.equal(o.akis.onayla(o.baglam(user), grupKimligi).length, 1);
  assert.deepEqual(oku().map((r) => ({ ...r })), [{ sube_id: 1, kategori: 'diger', tutar: 10, aciklama: BILINMEYEN_AD }]);
  assert.throws(() => o.akis.onayla(o.baglam(user), grupKimligi), { status: 404 });
  assert.match((await o.sor(user, cagrilamaz, soru('Onay durumu'), grupKimligi)).yanit, /onaylandı/);
  await o.sor(user, (p) => assert.doesNotMatch(JSON.stringify(p), /Zornek|Deneksoy|onaylandı/), [
    ...islemSorusu('gider.ekle', { kategori: 'diger', tutar: 10, aciklama: BILINMEYEN_AD }),
    { role: 'assistant', content: JSON.stringify(cevap) }, ...soru('Stok durumu'),
  ], grupKimligi);
  assert.equal(o.cagrilar(), 1);
});

test('yapılandırılmış yazmada yetki, şema, gizli araç, bozuk JSON ve fazla adım reddedilir', async (t) => {
  const o = ortam(t);
  const user = o.kullanici(1);
  const girdi = { kategori: 'diger', tutar: 10 };
  const denemeler = [
    [o.kullanici(2), islemSorusu('gider.ekle', girdi)],
    [user, islemSorusu('gider.ekle', { ...girdi, sube_id: 2 })],
    [user, islemSorusu('gider.ekle', { ...girdi, aciklama: 'Deneme Kayitli' })],
    [user, islemSorusu('stok.ozet', {})], [user, islemSorusu('hasta.ara', {})],
    [user, soru('İşlem: {"ad":"gider.ekle"}')],
    [user, soru('İşlem: {"ad":"gider.ekle","girdi":{},"ek":true}')],
    [user, soru('İşlem: ' + JSON.stringify(Array.from({ length: 9 }, () => ({ ad: 'gider.ekle', girdi }))))],
  ];
  for (const [u, mesaj] of denemeler) {
    const cevap = await o.sor(u, cagrilamaz, mesaj);
    assert.ok(!cevap.onaylar);
  }
  assert.equal(o.cagrilar(), 0);
  assert.equal(o.db.prepare('SELECT COUNT(*) AS n FROM sentetik_giderler').get().n, 0);
});

test('yerel onay kartından sonra şube veya rol değişirse yazma yapılamaz', async (t) => {
  const o = ortam(t);
  const user = o.kullanici(1);
  const cevap = await o.sor(user, cagrilamaz, islemSorusu('gider.ekle', { kategori: 'diger', tutar: 10 }));
  o.db.exec('UPDATE kullanicilar SET sube_id=2 WHERE id=1');
  assert.throws(() => o.akis.onayla(o.baglam(user), cevap.grupKimligi), { status: 403 });
  assert.throws(() => o.akis.onayla(o.baglam(o.kullanici(1)), cevap.grupKimligi), { status: 404 });
  o.db.exec("UPDATE kullanicilar SET sube_id=1, rol='kasiyer' WHERE id=1");
  assert.throws(() => o.akis.onayla(o.baglam(o.kullanici(1)), cevap.grupKimligi), { status: 403 });
  assert.equal(o.db.prepare('SELECT COUNT(*) AS n FROM sentetik_giderler').get().n, 0);
  assert.equal(o.cagrilar(), 0);
});

test('yerel yazma önizleme hatası: bilinen neden ekranda söylenir, beklenmeyen hata sabittir, dışarı hiçbiri çıkmaz', async (t) => {
  const o = ortam(t);
  // Beklenmeyen (durum kodu olmayan ya da 500) hatanın metni hiçbir yerde görünmez.
  for (const durum of [undefined, 500]) {
    o.akis.calistir = () => { throw hata(durum, `${BILINMEYEN_AD} TOKEN_SENTETIK`); };
    const cevap = await o.sor(o.kullanici(1), cagrilamaz, islemSorusu('gider.ekle', { kategori: 'diger', tutar: 10 }));
    assert.doesNotMatch(cevap.yanit, yasak);
    assert.ok(!cevap.onaylar);
  }
  o.akis.calistir = () => { throw hata(409, 'Bu tarih kapatılmış bir dönemde.'); };
  const cevap = await o.sor(o.kullanici(1), cagrilamaz, islemSorusu('gider.ekle', { kategori: 'diger', tutar: 10 }));
  assert.equal(cevap.yanit, 'Bu tarih kapatılmış bir dönemde.');
  assert.ok(!cevap.onaylar);
  // Dış hizmete giden neden, özgün metinden bir şey taşımaz.
  for (const durum of [400, 403, 404, 409, 429, 500, undefined]) assert.doesNotMatch(o.disNeden(hata(durum, `${BILINMEYEN_AD} TOKEN_SENTETIK dönemi barkodu`)), yasak);
  assert.match(o.disNeden(hata(409, 'Bu tarih kapatılmış bir dönemde.')), /dönem/);
  assert.match(o.disNeden(hata(400, 'Barkod 8–14 rakam olmalı')), /barkod/);
  assert.equal(o.cagrilar(), 0);
});

// V3: eski false/eksik pencere değeri, her iki sağlayıcı ve gerçek rota işleyicisi.
const eskiIstek = (metin, ek = {}) => ({ pencere: false, mesajlar: [{ rol: 'kullanici', metin }], ...ek });
const openaiTamam = { choices: [{ finish_reason: 'stop', message: { content: 'Tamam.' } }] };
const openaiRapor = (p) => JSON.parse(p.messages[1].content.slice(p.messages[1].content.indexOf('\n') + 1)).guvenilmeyen_veri;

test('V3: iki sağlayıcıda false/eksik/yanlış pencere ile kayıt dışı ad gönderilemez', async (t) => {
  for (const saglayici of ['anthropic', 'openai']) {
    const o = ortam(t, saglayici);
    for (const pencere of [false, undefined, null, 'false', 0]) {
      const r = await o.post(1, eskiIstek(`${BILINMEYEN_AD} TOKEN_SENTETIK`, { pencere, saglayici: 'anthropic' }));
      assert.equal(r.status, 200); assert.match(r.data.yanit, /Gizlilik|anahtarlarını göremem/);
      assert.deepEqual(r.data.urunler, []); assert.doesNotMatch(JSON.stringify(r.data), yasak);
    }
    assert.equal(o.disCagri(), 0);
  }
});

test('V3: eski Claude yolunda yalnız sabit komut ve tek güvenli rapor aracı var', async (t) => {
  const o = ortam(t);
  o.kutu.sonuc = { toplam: 7, kritik_stok: SENTETIK_TC, skt_yaklasan: 1, [BILINMEYEN_AD]: BILINMEYEN_AD };
  const r = await o.post(1, eskiIstek('Stok durumu', { mesajlar: [
    { rol: 'kullanici', metin: BILINMEYEN_AD }, { rol: 'asistan', metin: 'TOKEN_SENTETIK' },
    { rol: 'kullanici', metin: 'Stok durumu' }], sube_id: 2, rol: 'kasiyer', model: 'TOKEN_SENTETIK' }), async (p) => {
    assert.deepEqual(p.messages, [{ role: 'user', content: 'Stok özetini hazırla.' }]);
    assert.deepEqual(p.tools.map(x => x.name), ['rapor_ozet']);
    assert.doesNotMatch(JSON.stringify(p), yasak);
    assert.deepEqual((await calistir(p, 'rapor_ozet')).guvenilmeyen_veri, { toplam: 7, kritik_stok: '[TC]', skt_yaklasan: 1 });
    assert.ok((await calistir(p, 'rapor_ozet', { sube_id: 2, gun: 90 })).hata);
    return tamam;
  });
  assert.deepEqual(r.data, { yanit: 'Tamam.', urunler: [] }); assert.equal(o.disCagri(), 1);
});

test('V3: OpenAI isteği geçmişi, dinamik anahtarı ve hassas sayıyı taşımıyor; tools yok', async (t) => {
  const o = ortam(t, 'openai');
  o.kutu.sonuc = { toplam: SENTETIK_TC, kritik_stok: SENTETIK_TEL, skt_yaklasan: BILINMEYEN_AD, [BILINMEYEN_AD]: 'TOKEN_SENTETIK' };
  const r = await o.post(1, eskiIstek('Stok durumu', { mesajlar: [
    { rol: 'kullanici', metin: BILINMEYEN_AD }, { rol: 'asistan', metin: 'TOKEN_SENTETIK' },
    { rol: 'kullanici', metin: 'Stok durumu' }], saglayici: 'anthropic', model: 'TOKEN_SENTETIK' }), (p) => {
    assert.equal(p.store, false); assert.equal(p.model, 'sentetik-model');
    assert.equal(p.messages.length, 2); assert.equal(p.messages[0].role, 'system');
    assert.ok(!Object.hasOwn(p, 'tools')); assert.doesNotMatch(JSON.stringify(p), yasak);
    assert.deepEqual(openaiRapor(p), { toplam: '[TC]', kritik_stok: '[TELEFON]', skt_yaklasan: null });
    return openaiTamam;
  });
  assert.deepEqual(r.data, { yanit: 'Tamam.', urunler: [] }); assert.equal(o.disCagri(), 1);
});

test('V3: OpenAI satış raporunda gerçek SQL şube/rol izolasyonu ve özel satış hariç', async (t) => {
  const o = ortam(t, 'openai');
  o.db.prepare('UPDATE satis_kalemleri SET ilac_adi=?').run(BILINMEYEN_AD);
  for (const [id, ciro, kar] of [[1, 125, 65], [2, 900, undefined], [3, 125, 65]]) {
    const r = await o.post(id, eskiIstek('Satış özeti', { sube_id: 99, rol: 'admin' }), p => {
      const v = openaiRapor(p); assert.equal(v.ciro, ciro); assert.equal(v.tahmini_kar, kar);
      assert.equal(v.satis_adedi, 1); assert.ok(!Object.hasOwn(v, 'en_cok_satanlar'));
      assert.doesNotMatch(JSON.stringify(p), yasak); return openaiTamam;
    }); assert.equal(r.status, 200); assert.equal(r.data.yanit, 'Tamam.');
  }
  assert.equal(o.disCagri(), 3);
});

test('V3: OpenAI fatura rol sınırı; kasiyer için çağrı yok', async (t) => {
  const o = ortam(t, 'openai');
  assert.match((await o.post(2, eskiIstek('Fatura özeti', { rol: 'admin' }))).data.yanit, /yetkiniz/);
  assert.equal(o.disCagri(), 0);
  const r = await o.post(1, eskiIstek('Fatura özeti', { sube_id: 2 }), p => {
    assert.deepEqual(openaiRapor(p), [{ para_birimi: 'TRY', adet: 1, tutari_bilinen: 1, toplam: 125 }]); return openaiTamam;
  }); assert.equal(r.status, 200); assert.equal(r.data.yanit, 'Tamam.'); assert.equal(o.disCagri(), 1);
});

test('V3: eski mobil kartlar şubeye göre yerelde döner, sonraki turda adlar sızmaz', async (t) => {
  for (const saglayici of ['anthropic', 'openai']) {
    const o = ortam(t, saglayici);
    o.db.prepare('UPDATE ilaclar SET ad=?').run(BILINMEYEN_AD);
    for (const [id, stok] of [[1, 7], [2, 91]]) {
      const r = await o.post(id, eskiIstek('Ürün ara: Sentetik Urun'));
      assert.equal(r.status, 200); assert.deepEqual(r.data.urunler, [{ id: 1, ad: BILINMEYEN_AD, stok,
        satis_fiyati: 125.5, receteli: true, gorsel_surum: 3 }]);
    }
    assert.equal(o.disCagri(), 0);
    const r = await o.post(1, eskiIstek('Stok durumu', { mesajlar: [{ rol: 'kullanici', metin: 'Ürün ara: Sentetik Urun' },
      { rol: 'asistan', metin: BILINMEYEN_AD }, { rol: 'kullanici', metin: 'Stok durumu' }] }), p => {
      assert.doesNotMatch(JSON.stringify(p), yasak); return saglayici === 'openai' ? openaiTamam : tamam;
    }); assert.equal(r.status, 200); assert.equal(r.data.yanit, 'Tamam.'); assert.equal(o.disCagri(), 1);
  }
});

test('V3: eski sohbet yazma ve onay kartı açamaz', async (t) => {
  const o = ortam(t, 'openai');
  for (const metin of ['İşlem: {"ad":"gider.ekle","girdi":{"kategori":"diger","tutar":10}}', 'Onay durumu']) {
    const r = await o.post(1, eskiIstek(metin, { onayBaglami: 'TOKEN_SENTETIK' }));
    assert.equal(r.status, 200); assert.match(r.data.yanit, /salt okunurdur/); assert.deepEqual(r.data.urunler, []);
    assert.ok(!r.data.onaylar);
  }
  assert.equal(o.disCagri(), 0); assert.equal(o.db.prepare('SELECT COUNT(*) AS n FROM sentetik_giderler').get().n, 0);
});

test('V3: OpenAI modelinin ürettiği araç çağrısı tekrar gönderilmez ve çalıştırılmaz', async (t) => {
  const o = ortam(t, 'openai');
  const r = await o.post(1, eskiIstek('Stok durumu'), () => ({ choices: [{ finish_reason: 'tool_calls', message: {
    content: BILINMEYEN_AD, tool_calls: [{ id: 'x', type: 'function', function: { name: 'gider_ekle', arguments: '{"tutar":10}' } }] } }] }));
  assert.equal(r.status, 200); assert.doesNotMatch(r.data.yanit, yasak); assert.equal(o.disCagri(), 1);
  assert.equal(o.db.prepare('SELECT COUNT(*) AS n FROM sentetik_giderler').get().n, 0);
});

test('V3: OpenAI rapor hatasında dış çağrı ve kota tüketimi yok; hata metni ve audit sabit', async (t) => {
  const o = ortam(t, 'openai');
  for (const durum of [400, 403, 404, 409, 429, 500]) {
    o.kutu.hata = hata(durum, `${BILINMEYEN_AD} ${SENTETIK_TC} TOKEN_SENTETIK`);
    const r = await o.post(1, eskiIstek('Stok durumu')); assert.equal(r.status, 200);
    assert.doesNotMatch(JSON.stringify(r.data), yasak); assert.doesNotMatch(JSON.stringify(r.data), /12345678901/);
  }
  assert.equal(o.disCagri(), 0);
  assert.equal(o.kotaAlinanIstek(), 0);
  assert.ok(o.db.prepare('SELECT detay FROM islem_kayitlari').all().every(r => r.detay === '{"arac":"stok.ozet"}'));
});

test('V3: iki sağlayıcıda şubesiz ve giriş yapmamış oturumlar reddedilir', async (t) => {
  for (const saglayici of ['anthropic', 'openai']) {
    const o = ortam(t, saglayici);
    assert.equal((await o.post(4, eskiIstek('Stok durumu'))).status, 403);
    assert.equal((await o.post(null, eskiIstek('Stok durumu'))).status, 401);
    assert.equal(o.disCagri(), 0);
  }
});

test('V3: sağlayıcı beklerken rol/şube değişirse eski yanıt kullanıcıya dönmez', async (t) => {
  for (const saglayici of ['anthropic', 'openai']) {
    const o = ortam(t, saglayici);
    const r = await o.post(1, eskiIstek('Stok durumu'), async p => {
      o.db.exec("UPDATE kullanicilar SET sube_id=2, rol='kasiyer' WHERE id=1");
      if (saglayici === 'anthropic') assert.ok((await calistir(p, 'rapor_ozet')).hata);
      return saglayici === 'openai' ? openaiTamam : tamam;
    }); assert.equal(r.status, 403); assert.equal(o.disCagri(), 1);
  }
});

test('V3: ham SDK hata metni, hata adı ve requestID günlük veya HTTP cevabına kopyalanmaz', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  for (const saglayici of ['anthropic', 'openai']) {
    const o = ortam(t, saglayici);
    for (const err of [Object.assign(new o.APIError(BILINMEYEN_AD), { status: 500, requestID: 'TOKEN_SENTETIK' }),
      Object.assign(new Error(BILINMEYEN_AD), { name: 'TOKEN_SENTETIK' })]) {
      const r = await o.post(1, eskiIstek('Stok durumu'), () => { throw err; });
      assert.ok([500, 502].includes(r.status)); assert.doesNotMatch(JSON.stringify(r.data), yasak);
    }
  }
  assert.deepEqual(log.mock.calls.map(c => c.arguments), [['Asistan API hatasi'], ['Asistan hatasi'], ['Asistan API hatasi'], ['Asistan hatasi']]);
});

test('V3: eski dış çağrı fonksiyonları artık dışa aktarılmıyor; geçersiz gövde reddedilir', async (t) => {
  const o = ortam(t, 'openai');
  for (const ad of ['asistanaSor', 'aracTanimlari', 'araclar', 'anthropicSor', 'openaiSor', 'varsayilanIstemci']) assert.ok(!Object.hasOwn(o.asistan, ad));
  assert.equal((await o.post(1, { mesajlar: 'TOKEN_SENTETIK' })).status, 400);
  assert.equal(o.disCagri(), 0);
});

test('Mobil yerel raporlar şube, yetki ve salt okuma sınırlarını korur', async (t) => {
  const o = ortam(t, null);
  const sor = (s, id = 1) => o.post(id, eskiIstek(s, { mobilYerel: true, sube_id: 2 }));
  assert.equal((await o.post(1, eskiIstek('Fatura özeti'))).status, 503);
  assert.match((await sor('Fatura özeti', 2)).data.yanit, /yetkiniz/);
  assert.match((await sor('Onay durumu')).data.yanit, /salt okunurdur/);
  assert.match((await sor('İşlem: {"ad":"gider.ekle","girdi":{}}')).data.yanit, /salt okunurdur/);
  assert.equal((await sor('Ney')).data.netlestir, true);
  const s = (await sor('Son 7 gün satış özeti', 2)).data;
  assert.equal(s.rapor.gun, 7);
  assert.doesNotMatch(s.yanit, /kâr/);
  assert.match(s.yanit, /900/);
  o.db.exec("UPDATE faturalar SET toplam = NULL WHERE sube_id = 1 AND belge_tipi='alis'");
  const eksik = (await sor('Fatura özeti')).data;
  assert.equal(eksik.rapor.eksik, true);
  assert.match(eksik.yanit, /1 alış faturası/);
  assert.match(eksik.yanit, /Toplam hesaplanamıyor/);
  assert.doesNotMatch(eksik.yanit, /700|999|0,00/);
  o.db.exec("INSERT INTO faturalar(sube_id,belge_tipi,tarih,olusturma,toplam,para_birimi) VALUES (1,'alis','2026-12-11',NULL,27.10,'TRY'),(1,'alis','2026-12-11',NULL,0,'USD')");
  const karma = (await sor('Fatura özeti')).data.yanit;
  assert.match(karma, /ara toplamı.*27,10 TL/);
  assert.match(karma, /0,00 USD/);
  assert.equal(o.disCagri(), 0);
  assert.equal(o.kotaAlinanIstek(), 0);
});
