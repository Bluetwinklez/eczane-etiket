// Otomatik güncelleme: gece penceresi, yakın satış/işlem engeli, başarısızlık sınırı, varsayılan açık, yalnız yönetici.
// Ağ, yedek ve kurulum adımları sahtelenir; gerçek indirme ya da kurulum yapılmaz.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const G = require('../server/guncellemeServisi');
const { db, ayarYaz } = require('../server/db');

const DEPO = 'https://github.com/Bluetwinklez/eczane-etiket/releases/download/';
const KURULUM = Buffer.from('sahte kurulum '.repeat(50));
const OZET = crypto.createHash('sha256').update(KURULUM).digest('hex');
// Gerçek kayıtlarla karışmasın diye uzak bir tarih; saat bilgisayarın yerel saatidir.
const yerelAn = (saat, dakika = 0) => new Date(2030, 0, 15, saat, dakika).getTime();
const GECE = yerelAn(3);
const OGLEN = yerelAn(12);
const sqliteZaman = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');

let sunucu;
let admin;
let eczaci;
let kasiyer;
let geciciKok;
let yerel;
let cagrilar;

function sahteGithub(etiket = 'v2.10.0') {
  return async (adres) => {
    cagrilar.push(adres);
    if (adres.startsWith('https://api.github.com/')) {
      return new Response(JSON.stringify({
        tag_name: etiket, draft: false, prerelease: false, published_at: '2029-12-10T12:00:00Z', body: '- Yeni',
        assets: [{ name: 'Eczam-Kurulum.exe', state: 'uploaded', size: KURULUM.length }, { name: 'Eczam-Kurulum.exe.sha256', state: 'uploaded', size: 85 }]
      }), { status: 200 });
    }
    if (adres.startsWith(DEPO)) return new Response(null, { status: 302, headers: { location: 'https://objects.githubusercontent.com/x' + (adres.endsWith('.sha256') ? '/ozet' : '/exe') } });
    if (adres.endsWith('/ozet')) return new Response(`${OZET}  Eczam-Kurulum.exe\r\n`, { status: 200 });
    if (adres.endsWith('/exe')) return new Response(KURULUM, { status: 200 });
    return new Response('yok', { status: 404 });
  };
}

function kur(degisiklik = {}) {
  G.ayarla({
    fetchFn: sahteGithub(),
    surumFn: () => yerel,
    platform: 'win32',
    geciciKok,
    onbellekDosyasi: null,
    simdi: () => GECE,
    yedekAl: async () => { cagrilar.push('yedek'); return { basarili: true, dosya: 'x' }; },
    baslatici: async (b) => { cagrilar.push({ baslatildi: b }); },
    ...degisiklik
  });
}

const baslatma = () => cagrilar.find((c) => c && c.baslatildi)?.baslatildi;
const otoPut = (istemci, govde, koken = sunucu.base) => fetch(sunucu.base + '/api/sistem/guncelleme/otomatik', {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json', Cookie: istemci.cerez(), ...(koken ? { Origin: koken } : {}) },
  body: JSON.stringify(govde)
}).then(async (r) => ({ status: r.status, data: await r.json() }));

function hataKaydi(zaman, yeni = 'v2.10.0') {
  return { zaman: new Date(zaman).toISOString(), tur: 'sihirbaz', eski: 'v2.9.0', yeni, sonuc: 'basarisiz', aciklama: 'x', kullanici: 'otomatik', otomatik: true };
}

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());
beforeEach(async () => {
  G.sifirla();
  ayarYaz('guncelleme_bekleyen', '');
  ayarYaz('guncelleme_gecmisi', '');
  ayarYaz('guncelleme_otomatik', '');
  ayarYaz('guncelleme_erteleme', '');
  ayarYaz('guncelleme_etkinlik', '');
  db.prepare("DELETE FROM satislar WHERE tarih LIKE '2030-%'").run();
  db.prepare("DELETE FROM kasa_hareketleri WHERE tarih LIKE '2030-%'").run();
  db.prepare("DELETE FROM islem_kayitlari WHERE tarih LIKE '2030-%'").run();
  geciciKok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-oto-'));
  yerel = { surum: '2.9.0', commit: 'a'.repeat(40), kisa: 'aaaaaaa', kurulum: 'sihirbaz', etiket: 'v2.9.0' };
  cagrilar = [];
  kur();
});

test('varsayılan açık: ayar hiç yazılmamışsa otomatik güncelleme 02:00–05:00 açıktır', async () => {
  assert.deepEqual(G.otomatikAyar(), { acik: true, baslangic: '02:00', bitis: '05:00' });
  assert.deepEqual(G.otomatikAyarCoz('bozuk{'), { acik: true, baslangic: '02:00', bitis: '05:00' });
  assert.deepEqual(G.otomatikAyarCoz('{"acik":false,"baslangic":"25:00","bitis":"05:00"}'), { acik: false, baslangic: '02:00', bitis: '05:00' });
  kur({ simdi: () => OGLEN });
  const d = (await admin.get('/api/sistem/guncelleme')).data;
  assert.equal(d.otomatik.acik, true);
  assert.equal(d.otomatik.sonraki, 'bu_gece', 'yeni sürüm bu gece kurulacak');
  assert.equal(d.otomatik.engel, null);
});

test('indirme sırasında satış başlarsa kurulum ertelenir; aynı gece yeniden denenir', async () => {
  let an = GECE;
  let ilk = true;
  const indir = sahteGithub();
  kur({ simdi: () => an, fetchFn: async (adres, ...args) => {
    if (adres.endsWith('/exe') && ilk) {
      ilk = false;
      db.prepare('INSERT INTO satislar (sube_id, toplam_tutar, tarih) VALUES (1, 0, ?)').run(sqliteZaman(an));
    }
    return indir(adres, ...args);
  } });
  await G.zamanlayiciAdimi();
  await G.sonIslem();
  assert.equal(baslatma(), undefined);
  assert.equal(cagrilar.includes('yedek'), false);
  let d = await G.durumGetir();
  assert.equal(d.islem, null);
  assert.equal(d.bekleyen, null);
  assert.equal(d.gecmis.length, 0, 'erteleme başarısızlık kotasını tüketmez');
  assert.equal(d.otomatik.engel.kod, 'son_satis');
  assert.equal(Date.parse(d.otomatik.sonraki_deneme), GECE + 15 * 60000);
  assert.deepEqual(fs.readdirSync(geciciKok), [], 'ertelenen indirme temizlenir');
  an += 16 * 60000;
  await G.zamanlayiciAdimi();
  await G.sonIslem();
  assert.ok(baslatma());
  assert.ok(cagrilar.includes('yedek'));
  d = await G.durumGetir();
  assert.ok(d.bekleyen);
});

test('yedek sırasında başlayan iş başlatıcıdan hemen önce yeniden denetlenir', async () => {
  kur({ yedekAl: async () => {
    G.etkinlikBildir({ istemci: 'sentetik-yedek-istemci', acik: true }, { id: 3, sube_id: 1 });
    return { basarili: true };
  } });
  await G.zamanlayiciAdimi();
  await G.sonIslem();
  const d = await G.durumGetir();
  assert.equal(baslatma(), undefined);
  assert.equal(d.bekleyen, null);
  assert.equal(d.gecmis.length, 0);
  assert.equal(d.otomatik.engel.kod, 'acik_islem');
});

test('indirme 05:00 sınırını aşarsa sonraki pencere beklenir', async () => {
  let an = yerelAn(4, 59);
  const indir = sahteGithub();
  kur({ simdi: () => an, fetchFn: async (adres) => {
    if (adres.endsWith('/exe')) an = yerelAn(5);
    return indir(adres);
  } });
  await G.zamanlayiciAdimi();
  await G.sonIslem();
  assert.equal(baslatma(), undefined);
  assert.equal(cagrilar.includes('yedek'), false);
  assert.equal((await G.durumGetir()).otomatik.sonraki_deneme, new Date(yerelAn(2) + 86400000).toISOString());
  assert.equal((await G.durumGetir()).gecmis.length, 0);
});

test('30 dakika ertele yalnız yöneticiye ve aynı kökene açıktır; süre dolunca denenir', async () => {
  let an = GECE;
  kur({ simdi: () => an });
  await G.kontrolEt();
  const yol = '/api/sistem/guncelleme/ertele';
  assert.equal((await istemci(sunucu.base).onay(yol, {})).status, 401);
  assert.equal((await eczaci.onay(yol, {})).status, 403);
  assert.equal((await kasiyer.onay(yol, {})).status, 403);
  assert.equal((await admin.post(yol, {})).status, 403);
  assert.equal((await admin.post(yol, {}, { Origin: 'https://kotu.ornek' })).status, 403);
  const r = await admin.onay(yol, {});
  assert.equal(r.status, 200);
  assert.equal(Date.parse(r.data.otomatik.sonraki_deneme), an + 30 * 60000);
  assert.equal((await G.otomatikDene()).engel.kod, 'ertelendi');
  an += 30 * 60000;
  await G.zamanlayiciAdimi();
  await G.sonIslem();
  assert.ok(baslatma());
  assert.equal((await admin.onay(yol, {})).status, 409, 'başlatılmış kurulum ertelenmez');
});

test('04:45 ertelemesi pencere dışına kurulum planlamaz; ayar ve erteleme yeniden açılışta korunur', async () => {
  kur({ simdi: () => yerelAn(4, 45) });
  await G.kontrolEt();
  G.ertele();
  G.sifirla();
  kur({ simdi: () => yerelAn(4, 46) });
  const d = await G.durumGetir();
  assert.equal(d.otomatik.sonraki_deneme, new Date(yerelAn(2) + 86400000).toISOString());
  assert.deepEqual(G.otomatikAyar(), { acik: true, baslangic: '02:00', bitis: '05:00' });
});

test('etkinlik nedeniyle yeniden planlama yöneticinin 30 dakikasını kısaltmaz', async () => {
  let an = GECE;
  kur({ simdi: () => an });
  await G.kontrolEt();
  G.ertele();
  an += 60000;
  G.etkinlikBildir({ istemci: 'sentetik-otuz-dakika', acik: true }, { id: 3, sube_id: 1 });
  assert.equal((await G.otomatikDene()).engel.kod, 'acik_islem');
  G.etkinlikBildir({ istemci: 'sentetik-otuz-dakika', acik: false }, { id: 3, sube_id: 1 });
  an = GECE + 17 * 60000;
  assert.equal((await G.otomatikDene()).engel.kod, 'ertelendi');
  assert.equal((await G.durumGetir()).otomatik.erteleme_bitis, new Date(GECE + 30 * 60000).toISOString());
  assert.equal(baslatma(), undefined);
});

test('indirme sürerken yönetici erteleyebilir veya otomatiği kapatabilir', async () => {
  for (const eylem of [() => G.ertele(), () => G.otomatikAyarKaydet({ acik: false })]) {
    G.sifirla();
    ayarYaz('guncelleme_erteleme', '');
    ayarYaz('guncelleme_otomatik', '');
    const indir = sahteGithub();
    kur({ fetchFn: async (adres) => {
      if (adres.endsWith('/exe')) eylem();
      return indir(adres);
    } });
    await G.zamanlayiciAdimi();
    await G.sonIslem();
    assert.equal(baslatma(), undefined);
    assert.equal((await G.durumGetir()).gecmis.length, 0);
  }
});

test('yeni sürüm yokken erteleme reddedilir; elle seçimi ertelemeden etkilenmez', async () => {
  assert.throws(() => G.ertele(), /Bekleyen güncelleme yok/);
  await G.kontrolEt();
  G.otomatikAyarKaydet({ acik: false });
  G.ertele();
  assert.equal(G.otomatikAyar().acik, false);
  assert.equal((await G.durumGetir()).otomatik.sonraki_deneme, null);
  assert.equal((await G.otomatikDene()).engel.kod, 'kapali');
});

test('etkinlik bildirimi oturum ister; gövdedeki şubeyi kabul etmez ve başka sekme işi kapatamaz', async () => {
  const yol = '/api/sistem/guncelleme/etkinlik';
  const govde = { istemci: 'sentetik-kasa-istemci', acik: true, sube_id: 999, kullanici_id: 999 };
  assert.equal((await istemci(sunucu.base).onay(yol, govde)).status, 401);
  assert.equal((await kasiyer.post(yol, govde)).status, 403);
  assert.equal((await kasiyer.onay(yol, { ...govde, acik: 'evet' })).status, 400);
  assert.equal((await kasiyer.onay(yol, { ...govde, istemci: '../gecersiz' })).status, 400);
  assert.equal((await kasiyer.onay(yol, govde)).status, 204);
  assert.equal((await admin.onay(yol, { ...govde, acik: false })).status, 204);
  const kayit = JSON.parse(require('../server/db').ayarOku('guncelleme_etkinlik'));
  assert.equal(kayit.length, 1);
  assert.equal(kayit[0].sube_id, 1);
  assert.notEqual(kayit[0].kullanici_id, 999);
  assert.equal(G._ic.mesgulMu().kod, 'acik_islem');
});

test('açık iş yenilendikçe korunur; kapandıktan sonra 15 dakika beklenir', async () => {
  let an = GECE;
  kur({ simdi: () => an });
  const veri = { istemci: 'sentetik-stok-istemci', acik: true };
  const user = { id: 3, sube_id: 2 };
  G.etkinlikBildir(veri, user);
  an += 14 * 60000;
  G.etkinlikBildir(veri, user);
  an += 14 * 60000;
  assert.equal(G._ic.mesgulMu().kod, 'acik_islem');
  G.etkinlikBildir({ ...veri, acik: false }, user);
  assert.equal(G._ic.mesgulMu().kod, 'yakin_islem');
  an += 15 * 60000 + 1;
  assert.equal(G._ic.mesgulMu(), null);
});

test('git kurulumu da yedek sonrası başlayan açık satışla kesilmeden ertelenir', async () => {
  yerel = { surum: '2.9.0', commit: 'a'.repeat(40), kisa: 'aaaaaaa', kurulum: 'git' };
  kur({ fetchFn: async () => new Response(JSON.stringify({ sha: 'b'.repeat(40), commit: { message: 'Sentetik', committer: { date: '2029-12-10T10:00:00Z' } } })),
    yedekAl: async () => {
      G.etkinlikBildir({ istemci: 'sentetik-git-istemci', acik: true }, { id: 3, sube_id: 1 });
      return { basarili: true };
    } });
  await G.zamanlayiciAdimi();
  await G.sonIslem();
  assert.equal(baslatma(), undefined);
  assert.equal((await G.durumGetir()).gecmis.length, 0);
});

test('yalnız yönetici değiştirir; seçim hemen geçerli olur ve geri açılabilir', async () => {
  assert.equal((await otoPut(eczaci, { acik: false })).status, 403);
  assert.equal((await otoPut(kasiyer, { acik: false })).status, 403);
  assert.equal((await otoPut(admin, { acik: false }, null)).status, 403, 'Origin olmadan değişmez');
  assert.equal((await otoPut(admin, { acik: false }, 'https://kotu.ornek')).status, 403);
  assert.equal(G.otomatikAyar().acik, true);

  let r = await otoPut(admin, { acik: false });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.otomatik.acik, false);
  assert.equal(G.otomatikAyar().acik, false, 'yeniden başlatmadan geçerli');
  assert.equal((await G.otomatikDene()).engel.kod, 'kapali');
  assert.equal(baslatma(), undefined);

  assert.equal((await otoPut(admin, { acik: 'evet' })).status, 400);
  assert.equal((await otoPut(admin, { baslangic: '3:00' })).status, 400);
  assert.equal((await otoPut(admin, { baslangic: '05:00', bitis: '05:00' })).status, 400);
  r = await otoPut(admin, { acik: true, baslangic: '01:30', bitis: '04:00' });
  assert.equal(r.status, 200);
  assert.deepEqual(G.otomatikAyar(), { acik: true, baslangic: '01:30', bitis: '04:00' });
  const kayit = db.prepare("SELECT detay FROM islem_kayitlari WHERE kaynak = 'ayar_degisikligi' ORDER BY id DESC LIMIT 1").get();
  assert.match(kayit.detay, /01:30/, 'değişiklik işlem kaydına girer');
});

test('pencere: başlangıç dahil, bitiş hariç; gece yarısını aşan aralık', () => {
  const { pencereIcinde } = G._ic;
  const a = { baslangic: '02:00', bitis: '05:00' };
  assert.equal(pencereIcinde(a, yerelAn(2)), true);
  assert.equal(pencereIcinde(a, yerelAn(4, 59)), true);
  assert.equal(pencereIcinde(a, yerelAn(5)), false);
  assert.equal(pencereIcinde(a, yerelAn(1, 59)), false);
  const gece = { baslangic: '23:00', bitis: '02:00' };
  assert.equal(pencereIcinde(gece, yerelAn(23, 30)), true);
  assert.equal(pencereIcinde(gece, yerelAn(1)), true);
  assert.equal(pencereIcinde(gece, yerelAn(12)), false);
});

test('pencere içinde zamanlayıcı yeni sürümü denetler ve aynı güvenli akışla kurar; geçmişe otomatik yazılır', async () => {
  await G.zamanlayiciAdimi();
  await G.sonIslem();
  const b = baslatma();
  assert.ok(b, 'kurulum başlatılmalı');
  assert.ok(cagrilar.includes('yedek'), 'önce yedek alınır');
  assert.ok(cagrilar.some((c) => typeof c === 'string' && c.endsWith('.sha256')), 'SHA-256 özeti indirilir');
  let d = (await admin.get('/api/sistem/guncelleme')).data;
  assert.equal(d.bekleyen.yeni, 'v2.10.0');
  assert.equal((await G.otomatikDene()).basladi, false, 'ikinci kez başlamaz');

  fs.writeFileSync(path.join(b.klasor, 'sonuc.txt'), '0');
  yerel = { ...yerel, etiket: 'v2.10.0' };
  G.bekleyeniSonuclandir();
  d = (await admin.get('/api/sistem/guncelleme')).data;
  assert.equal(d.gecmis[0].sonuc, 'basarili');
  assert.equal(d.gecmis[0].otomatik, true);
  assert.equal(d.gecmis[0].kullanici, 'otomatik');
});

test('pencere dışında kurulmaz; pencerede kontrol 30 dakikada bir, dışında 6 saatte bir', async () => {
  kur({ simdi: () => OGLEN });
  await G.zamanlayiciAdimi();
  const ilk = cagrilar.filter((c) => typeof c === 'string' && c.startsWith('https://api.github.com/')).length;
  assert.equal(ilk, 1);
  assert.equal(baslatma(), undefined);
  assert.equal((await G.otomatikDene()).engel.kod, 'pencere_disi');
  kur({ simdi: () => OGLEN + 45 * 60 * 1000 });
  await G.zamanlayiciAdimi();
  assert.equal(cagrilar.filter((c) => typeof c === 'string' && c.startsWith('https://api.github.com/')).length, 1, 'gündüz önbellek 6 saat geçerli');
  G.sifirla();
  kur({ simdi: () => GECE - 40 * 60 * 1000 });
  await G.kontrolEt();
  kur({ simdi: () => GECE, baslatici: async () => { throw new Error('test: başlatılmasın'); } });
  await G.zamanlayiciAdimi();
  await G.sonIslem();
  // Pencerede 30 dakikadan eski önbellek yenilenir (+1), kurulum da başlamadan GitHub'a yeniden sorar (+1).
  assert.equal(cagrilar.filter((c) => typeof c === 'string' && c.startsWith('https://api.github.com/')).length, 4);
});

test('son 15 dakikada satış ya da kasa hareketi, son 10 dakikada kullanıcı işlemi varsa beklenir', async () => {
  await G.kontrolEt();
  const satis = db.prepare('INSERT INTO satislar (sube_id, toplam_tutar, tarih) VALUES (1, 10, ?)').run(sqliteZaman(GECE - 10 * 60 * 1000));
  assert.equal((await G.otomatikDene()).engel.kod, 'son_satis');
  db.prepare('UPDATE satislar SET tarih = ? WHERE id = ?').run(sqliteZaman(GECE - 20 * 60 * 1000), satis.lastInsertRowid);
  // İleri tarihli kayıt (ör. Medula aktarımı öğlen 12:00 yazar) engellemez.
  db.prepare('INSERT INTO satislar (sube_id, toplam_tutar, tarih) VALUES (1, 10, ?)').run(sqliteZaman(GECE + 6 * 60 * 60 * 1000));
  assert.equal(G._ic.mesgulMu(GECE), null);

  db.prepare("INSERT INTO kasa_hareketleri (sube_id, tip, tutar, aciklama, tarih) VALUES (1, 'giris', 5, 'test', ?)").run(sqliteZaman(GECE - 5 * 60 * 1000));
  assert.equal(G._ic.mesgulMu(GECE).kod, 'son_satis');
  db.prepare("DELETE FROM kasa_hareketleri WHERE tarih LIKE '2030-%'").run();

  const ekle = db.prepare("INSERT INTO islem_kayitlari (tarih, kullanici_id, kullanici_adi, yontem, yol, durum_kodu) VALUES (?, 1, 'admin', 'POST', ?, 200)");
  ekle.run(sqliteZaman(GECE - 5 * 60 * 1000), '/api/sistem/guncelleme/otomatik');
  assert.equal(G._ic.mesgulMu(GECE), null, 'güncelleme ayarının kendisi engellemez');
  ekle.run(sqliteZaman(GECE - 5 * 60 * 1000), '/api/ilaclar/5');
  assert.equal((await G.otomatikDene()).engel.kod, 'kullanici_etkin');
  assert.equal(baslatma(), undefined);
});

test('başarısızlık sınırı: 24 saat içinde aynı sürüm denenmez, 2 başarısızlıktan sonra durur ve uyarı gösterilir', async () => {
  await G.kontrolEt();
  ayarYaz('guncelleme_gecmisi', JSON.stringify([hataKaydi(GECE - 60 * 60 * 1000)]));
  assert.equal((await G.otomatikDene()).engel.kod, 'yakinda_basarisiz');
  ayarYaz('guncelleme_gecmisi', JSON.stringify([hataKaydi(GECE - 25 * 60 * 60 * 1000), hataKaydi(GECE - 60 * 60 * 1000, 'v2.9.5')]));
  assert.equal(G._ic.otomatikEngel({ mesgulDenetle: false }), null, 'farklı sürümün hatası ve 24 saatten eski hata engellemez');
  ayarYaz('guncelleme_gecmisi', JSON.stringify([hataKaydi(GECE - 2 * 86400000), hataKaydi(GECE - 3 * 86400000)]));
  assert.equal((await G.otomatikDene()).engel.kod, 'durduruldu');
  const d = (await admin.get('/api/sistem/guncelleme')).data;
  assert.equal(d.otomatik.engel.kod, 'durduruldu');
  assert.match(d.otomatik.engel.mesaj, /elle güncelleyin/);
  assert.equal(d.guncellenebilir, true, 'elle güncelleme yine mümkün');
  assert.equal(baslatma(), undefined);
});

test('başarısız otomatik kurulum geçmişe otomatik olarak yazılır; git hatası hedef sürümle kaydedilir', async () => {
  kur({ yedekAl: async () => ({ basarili: false, hata: 'bozuk' }) });
  await G.kontrolEt();
  assert.equal((await G.otomatikDene()).basladi, true);
  await G.sonIslem();
  const g = G._ic.otomatikEngel({ mesgulDenetle: false });
  assert.equal(g.kod, 'yakinda_basarisiz');

  G.sifirla();
  ayarYaz('guncelleme_gecmisi', '');
  yerel = { surum: '2.9.0', commit: 'a'.repeat(40), kisa: 'aaaaaaa', kurulum: 'git', etiket: null };
  kur({ fetchFn: async () => new Response(JSON.stringify({ sha: 'b'.repeat(40), commit: { message: 'Yeni', committer: { date: '2029-12-10T10:00:00Z' } } }), { status: 200 }) });
  await G.kontrolEt();
  assert.equal((await G.otomatikDene()).basladi, true);
  await G.sonIslem();
  fs.writeFileSync(path.join(baslatma().klasor, 'sonuc.txt'), '1');
  G.bekleyeniSonuclandir();
  const gecmis = (await admin.get('/api/sistem/guncelleme')).data.gecmis;
  assert.equal(gecmis[0].yeni, 'bbbbbbb');
  assert.equal(gecmis[0].otomatik, true);
  assert.equal(G._ic.otomatikEngel({ mesgulDenetle: false }).kod, 'yakinda_basarisiz');
});

test('Windows dışında ya da kurulum türü bilinmiyorsa otomatik güncelleme başlamaz', async () => {
  kur({ platform: 'linux' });
  await G.kontrolEt();
  assert.equal((await G.otomatikDene()).engel.kod, 'platform');
  kur({ platform: 'win32' });
  yerel = { surum: '2.9.0', commit: null, kisa: null, kurulum: null, etiket: null };
  assert.equal((await G.otomatikDene()).engel.kod, 'kurulum_bilinmiyor');
  assert.equal(baslatma(), undefined);
});

test('arayüz: otomatik / elle iki seçenekli, yalnız yöneticiye açık, metinler textContent ile', () => {
  const kaynak = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'sistemAraclari.js'), 'utf8');
  const blok = kaynak.slice(kaynak.indexOf('function otomatikCiz'));
  assert.match(kaynak, /value="otomatik"/);
  assert.match(kaynak, /value="elle"/);
  assert.match(blok, /if \(!yonetici\(\)\)/);
  assert.match(blok, /Api\.put\(API \+ '\/otomatik'/);
  assert.ok(!/innerHTML/.test(blok), 'durum satırı innerHTML ile yazılmaz');
  const { WebDil } = (() => {
    const kod = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'web-dil.js'), 'utf8');
    return new Function('localStorage', 'document', 'navigator', kod + '\nreturn { WebDil };')({ getItem: () => 'en', setItem() {} }, { documentElement: {} }, { language: 'en' });
  })();
  assert.equal(WebDil.t('Sonraki otomatik güncelleme: bu gece {aralik}', { aralik: '02:00–05:00' }), 'Next automatic update: tonight 02:00–05:00');
});

test('eski süreçten kalan önbellek: kurulumdan sonra geri sürüm önerilmez', async () => {
  const dosya = path.join(geciciKok, 'guncelleme-durumu.json');
  fs.writeFileSync(dosya, JSON.stringify({
    yerel_surum: 'v1.14.63',
    sonuc: { durum: 'yeni_surum_var', uzak: { etiket: 'v1.14.77', tarih: '2029-12-10T12:00:00Z', boyut: KURULUM.length, notlar: [] } },
    son_kontrol: new Date(GECE - 60 * 1000).toISOString(), son_hata: null
  }));
  yerel = { kurulum: 'sihirbaz', etiket: 'v1.14.78', surum: '1.14.78' };
  kur({ onbellekDosyasi: dosya, fetchFn: sahteGithub('v1.14.78') });
  const d = await G.durumGetir();
  assert.notEqual(d.durum, 'yeni_surum_var');
  assert.equal(d.guncellenebilir, false);
  assert.equal(d.otomatik.sonraki === 'bu_gece', false);
  assert.equal(G._ic.otomatikEngel({ mesgulDenetle: false }).kod, 'yeni_surum_yok');
  await assert.rejects(() => G.guncelle({ hedef: 'v1.14.77', kullanici: 'x' }), /güncel|yeni değil/);
});

test('sürüm önbellekte aynı bile olsa uzak <= yerel ise guncel sayılır', async () => {
  yerel = { kurulum: 'sihirbaz', etiket: 'v1.14.78', surum: '1.14.78' };
  kur({ fetchFn: sahteGithub('v1.14.77') });
  G.ayarla({});
  const dosya = path.join(geciciKok, 'g2.json');
  fs.writeFileSync(dosya, JSON.stringify({
    yerel_surum: 'v1.14.78',
    sonuc: { durum: 'yeni_surum_var', uzak: { etiket: 'v1.14.77', boyut: 1, notlar: [] } },
    son_kontrol: new Date(GECE).toISOString(), son_hata: null
  }));
  G.ayarla({ onbellekDosyasi: dosya });
  const d = await G.durumGetir();
  assert.equal(d.durum, 'guncel');
  assert.equal(d.guncellenebilir, false);
});

test('önbellek yerel sürümü yazar; sürüm değişince eski önbellek yok sayılır', async () => {
  const dosya = path.join(geciciKok, 'g3.json');
  yerel = { kurulum: 'sihirbaz', etiket: 'v1.14.63', surum: '1.14.63' };
  kur({ onbellekDosyasi: dosya, fetchFn: sahteGithub('v1.14.77') });
  await G.kontrolEt();
  assert.equal(JSON.parse(fs.readFileSync(dosya, 'utf8')).yerel_surum, 'v1.14.63');
  G.sifirla();
  yerel = { kurulum: 'sihirbaz', etiket: 'v1.14.78', surum: '1.14.78' };
  let sorgu = 0;
  kur({ onbellekDosyasi: dosya, fetchFn: async (...a) => { sorgu++; return sahteGithub('v1.14.78')(...a); } });
  const d = await G.durumGetir();
  assert.equal(sorgu, 1);
  assert.equal(d.durum, 'guncel');
});
