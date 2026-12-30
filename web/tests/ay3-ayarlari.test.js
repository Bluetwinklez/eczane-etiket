const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { sunucuBaslat, istemci, girisliIstemci } = require('./helpers');
const { db, ayarOku, ayarYaz } = require('../server/db');

const yol = '/api/sistem/ayarlar';
const isletme = { kasiyer_indirim_limiti: 24, kor_kapanis: true, kasiyer_kasa_cikis_limiti: 500 };
let sunucu;
let admin;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
after(() => sunucu?.kapat());

test('ayar dışa aktarımı yalnızca açık izin listesini ve doğrulanmış alanları içerir', async () => {
  ayarYaz('session_secret', 'SAHTE-GIZLI-DEGER');
  ayarYaz('yeni_bilinmeyen_ayar', 'SAHTE-BILINMEYEN');
  ayarYaz('gun_sonu_eposta', JSON.stringify({ adres: 'sahte@example.invalid' }));
  ayarYaz('isletme_ayarlari', JSON.stringify({ ...isletme, token: 'SAHTE-IC-DEGER' }));
  const r = await admin.get(yol + '/disa-aktar');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /attachment.*\.json/);
  assert.deepEqual(r.data, { bicim: 1, ayarlar: { isletme_ayarlari: isletme, yedek_belgeler_dahil: false } });
});

test('içe aktarma önizleme ister, tek geçersiz değer veya dokunulmaz anahtar tüm isteği reddeder', async () => {
  const aktar = (ayarlar, onay) => admin.post(yol + '/ice-aktar', { bicim: 1, ayarlar, ...(onay === undefined ? {} : { onay }) });
  const once = ayarOku('isletme_ayarlari');
  for (const ayarlar of [
    { isletme_ayarlari: { ...isletme, kor_kapanis: 'true' }, yedek_belgeler_dahil: true },
    { isletme_ayarlari: { ...isletme, token: 'SAHTE-IC-DEGER' } },
    ...['hesap_kilidi', 'oturum_suresi', 'guncelleme_imzasi', 'tc_denetimi', 'session_secret'].map((anahtar) =>
      ({ yedek_belgeler_dahil: true, [anahtar]: 'SAHTE-YASAK-DEGER' }))
  ]) assert.equal((await aktar(ayarlar)).status, 400);
  assert.equal(ayarOku('isletme_ayarlari'), once);
  assert.notEqual(ayarOku('yedek_belgeler_dahil'), '1');
  const ayarlar = { isletme_ayarlari: { ...isletme, kasiyer_indirim_limiti: 40 }, yedek_belgeler_dahil: true };
  assert.equal((await aktar(ayarlar, 'gecersiz')).status, 409);
  const onizleme = await aktar(ayarlar);
  assert.equal(onizleme.status, 200);
  assert.deepEqual(onizleme.data.degisiklikler[0], { anahtar: 'isletme_ayarlari', once: isletme, sonra: ayarlar.isletme_ayarlari });
  assert.equal(ayarOku('isletme_ayarlari'), once);
  ayarYaz('yedek_belgeler_dahil', '1');
  assert.equal((await aktar(ayarlar, onizleme.data.onay)).status, 409);
  ayarYaz('yedek_belgeler_dahil', '0');
  const guncel = await aktar(ayarlar);
  assert.equal((await aktar(ayarlar, guncel.data.onay)).status, 200);
  assert.deepEqual((await admin.get(yol + '/disa-aktar')).data.ayarlar.isletme_ayarlari, ayarlar.isletme_ayarlari);
  assert.equal(ayarOku('yedek_belgeler_dahil'), '1');
  const { data: kayitlar } = await admin.get(yol + '/degisiklikler');
  const kayit = kayitlar.find((x) => x.anahtar === 'isletme_ayarlari');
  assert.equal(kayit.kullanici_adi, 'admin');
  assert.ok(kayit.tarih);
  assert.deepEqual(kayit.once, isletme);
  assert.deepEqual(kayit.sonra, ayarlar.isletme_ayarlari);
});

test('aktarım, son değişiklikler ve bildirim sıfırlama yönetici yetkisi ister', async () => {
  for (const [c, kod] of [[istemci(sunucu.base), 401], [await girisliIstemci(sunucu.base, 'eczaci'), 403],
    [await girisliIstemci(sunucu.base, 'kasiyer'), 403]]) {
    assert.equal((await c.get(yol + '/disa-aktar')).status, kod);
    assert.equal((await c.post(yol + '/ice-aktar')).status, kod);
    assert.equal((await c.get(yol + '/degisiklikler')).status, kod);
    assert.equal((await c.post(yol + '/bildirimleri-sifirla')).status, kod);
  }
});

test('işlem kaydı eski ve yeni güvenli değerleri, gizli ayarda yalnızca anahtarı tutar', async () => {
  assert.equal((await admin.put('/api/gun-sonu/ayar', { adres: 'kayda-girmesin@example.invalid', aktif: true })).status, 200);
  assert.equal((await admin.put('/api/ayarlar', { kasiyer_indirim_limiti: 51 })).status, 200);
  const r = await admin.get(yol + '/degisiklikler');
  assert.equal(r.status, 200);
  assert.ok(r.data.length <= 20);
  const gizli = r.data.find((x) => x.anahtar === 'gun_sonu_eposta');
  assert.equal(gizli.degisiklik, 'değiştirildi');
  assert.ok(!('once' in gizli) && !('sonra' in gizli));
  const guvenli = r.data.find((x) => x.anahtar === 'isletme_ayarlari');
  assert.equal(guvenli.once.kasiyer_indirim_limiti, 40);
  assert.equal(guvenli.sonra.kasiyer_indirim_limiti, 51);
  assert.equal(guvenli.kullanici_adi, 'admin');
  assert.ok(guvenli.tarih);
  assert.equal(db.prepare("SELECT COUNT(*) AS adet FROM islem_kayitlari WHERE detay LIKE '%kayda-girmesin%' OR detay LIKE '%SAHTE-YASAK-DEGER%' OR detay LIKE '%SAHTE-IC-DEGER%'").get().adet, 0);
});

test('bildirimleri sıfırlama günlük ve aylık gönderim ayarlarını varsayılana döndürür', async () => {
  const r = await admin.put('/api/aylik-rapor/ayar', { adres: 'rapor@example.invalid', aktif: true, saat: '12:00' });
  assert.equal(r.status, 200);
  assert.equal((await admin.post(yol + '/bildirimleri-sifirla', { onay: true })).status, 200);
  for (const [adres, saat] of [['/api/gun-sonu/ayar', '21:00'], ['/api/aylik-rapor/ayar', '08:00']]) {
    const { data } = await admin.get(adres);
    assert.equal(data.adres, '');
    assert.equal(data.aktif, false);
    assert.equal(data.saat, saat);
  }
  const { data: kayitlar } = await admin.get(yol + '/degisiklikler');
  const kayit = kayitlar.find((x) => x.anahtar.startsWith('aylik_yonetici_raporu:'));
  assert.equal(kayit.degisiklik, 'değiştirildi');
  assert.ok(!('once' in kayit) && !('sonra' in kayit));
});

test('ayar araması Türkçe harfleri ve birleşik aksanları katlar', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/views/sistem.js'), 'utf8'), { window });
  const katla = window.Views.sistem.aramaKatla;
  assert.equal(katla(' I\u0307ŞIK  SAĞLIĞI, ÖÇÜ '), 'isik sagligi, ocu');
  assert.equal(katla('İki Adımlı GİRİŞ'), 'iki adimli giris');
});

test('reddedilen ayar istekleri yalnızca durum kaydına girer', async () => {
  const once = db.prepare('SELECT MAX(id) AS id FROM islem_kayitlari').get().id;
  assert.equal((await admin.put('/api/GUN-SONU/ayar/?kaynak=test', { adres: 'SAHTE-GECERSIZ-ADRES' })).status, 400);
  assert.equal((await admin.post(yol + '/ice-aktar', { bicim: 1, ayarlar: { session_secret: 'SAHTE-GECERSIZ-DEGER' } })).status, 400);
  const kayitlar = db.prepare('SELECT kaynak, durum_kodu, detay FROM islem_kayitlari WHERE id > ? ORDER BY id').all(once);
  assert.deepEqual(kayitlar.map(({ kaynak, durum_kodu, detay }) => [kaynak, durum_kodu, detay]), [
    ['GUN-SONU', 400, null], ['sistem', 400, null]
  ]);
});

test('ayar yazan eski ve yeni uçlar tek ayrıntılı kayıt üretir', async () => {
  const once = db.prepare('SELECT MAX(id) AS id FROM islem_kayitlari').get().id;
  assert.equal((await admin.put('/api/belgeler/yedek-ayari', { dahil: false })).status, 200);
  assert.equal((await admin.put('/api/belgeler/yedek-ayari', { dahil: false })).status, 200);
  const aktar = (onay) => admin.post(yol + '/ice-aktar', { bicim: 1, ayarlar: { yedek_belgeler_dahil: true }, onay });
  const onizleme = await aktar();
  assert.equal((await aktar(onizleme.data.onay)).status, 200);
  const ekran = await admin.get('/api/musteri-ekrani/anahtar?yenile=1');
  assert.equal(ekran.status, 200);
  assert.ok(ekran.data.anahtar);

  const kayitlar = db.prepare('SELECT kayit_id, detay FROM islem_kayitlari WHERE id > ? AND kaynak = ? ORDER BY id')
    .all(once, 'ayar_degisikligi');
  assert.deepEqual(kayitlar.map(({ kayit_id, detay }) => [kayit_id, JSON.parse(detay)]), [
    ['yedek_belgeler_dahil', { once: true, sonra: false }],
    ['yedek_belgeler_dahil', { once: false, sonra: true }],
    [`musteri_ekrani_anahtari_${db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id}`, { degisiklik: 'değiştirildi' }]
  ]);
  assert.equal(db.prepare('SELECT COUNT(*) AS adet FROM islem_kayitlari WHERE id > ? AND instr(detay, ?) > 0').get(once, ekran.data.anahtar).adet, 0);
});
