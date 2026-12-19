// Tek tıkla güncelleme: ağ, yedek ve kurulum adımları sahtelenir; gerçek indirme ya da kurulum yapılmaz.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const G = require('../server/guncellemeServisi');
const { notMaddeleri } = require('../server/surum');
const { ayarYaz } = require('../server/db');

const COMMIT = 'a'.repeat(40);
const DEPO = 'https://github.com/Bluetwinklez/eczane-etiket/releases/download/';
const KURULUM = Buffer.from('sahte kurulum dosyasi icerigi '.repeat(100));
const OZET = crypto.createHash('sha256').update(KURULUM).digest('hex');

let sunucu;
let admin;
let eczaci;
let kasiyer;
let geciciKok;
let yerel;
let cagrilar;

function yayin(etiket, govde = '- **Fatura**: yeni ekran <script>alert(1)</script>\n  - alt madde\n- İkinci madde') {
  return {
    tag_name: etiket, draft: false, prerelease: false, published_at: '2026-12-10T12:00:00Z', body: govde,
    assets: [
      { name: 'Eczam-Kurulum.exe', state: 'uploaded', size: KURULUM.length },
      { name: 'Eczam-Kurulum.exe.sha256', state: 'uploaded', size: 85 }
    ]
  };
}

// GitHub'ı taklit eder: API yanıtı, github.com'dan varlık sunucusuna yönlendirme, dosya içeriği.
function sahteGithub({ etiket = 'v2.10.0', ozet = OZET, icerik = KURULUM, yonlendir = 'https://objects.githubusercontent.com/x', apiHata = false } = {}) {
  return async (adres, secenek = {}) => {
    cagrilar.push(adres);
    if (adres.startsWith('https://api.github.com/')) {
      if (apiHata) throw new Error('ağ yok');
      return new Response(JSON.stringify(yayin(etiket)), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    assert.equal(secenek.redirect, 'manual', 'yönlendirmeler elle denetlenmeli');
    if (adres.startsWith(DEPO)) return new Response(null, { status: 302, headers: { location: yonlendir + (adres.endsWith('.sha256') ? '/ozet' : '/exe') } });
    if (adres.endsWith('/ozet')) return new Response(`${ozet}  Eczam-Kurulum.exe\r\n`, { status: 200 });
    if (adres.endsWith('/exe')) return new Response(icerik, { status: 200, headers: { 'content-length': String(icerik.length) } });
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
    yedekAl: async () => { cagrilar.push('yedek'); return { basarili: true, dosya: 'x' }; },
    baslatici: async (b) => { cagrilar.push({ baslatildi: b }); },
    ...degisiklik
  });
}

const geciciKlasorler = () => fs.readdirSync(geciciKok).filter((ad) => ad.startsWith('eczam-guncelleme-'));
const sonBaslatma = () => cagrilar.find((c) => c && c.baslatildi)?.baslatildi;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());
beforeEach(() => {
  G.sifirla();
  ayarYaz('guncelleme_bekleyen', '');
  ayarYaz('guncelleme_gecmisi', '');
  geciciKok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-gt-'));
  yerel = { surum: '2.9.0', commit: COMMIT, kisa: 'aaaaaaa', kurulum: 'sihirbaz', etiket: 'v2.9.0' };
  cagrilar = [];
  kur();
});

test('durum: yeni sürüm, boyut, düz metin notlar ve kurulum türü; kasiyer göremez', async () => {
  const r = await admin.get('/api/sistem/guncelleme');
  assert.equal(r.status, 200);
  assert.equal(r.data.durum, 'yeni_surum_var');
  assert.equal(r.data.uzak.etiket, 'v2.10.0');
  assert.equal(r.data.uzak.boyut, KURULUM.length);
  assert.equal(r.data.kurulum_turu, 'sihirbaz');
  assert.equal(r.data.kurulu_surum, 'v2.9.0');
  assert.equal(r.data.guncellenebilir, true);
  assert.ok(r.data.son_kontrol);
  assert.equal(r.data.uzak.notlar[0].baslik, 'Fatura: yeni ekran <script>alert(1)</script>', 'not HTML olarak değil, düz metin olarak gelir');
  assert.deepEqual(r.data.uzak.notlar[0].alt, ['alt madde']);
  assert.equal((await eczaci.get('/api/sistem/guncelleme')).status, 200);
  assert.equal((await kasiyer.get('/api/sistem/guncelleme')).status, 403);
  // Önbellekten döner: ikinci istek GitHub'a gitmez.
  const once = cagrilar.length;
  await admin.get('/api/sistem/guncelleme');
  assert.equal(cagrilar.length, once);
});

test('notlar: uzunluk ve madde sayısı sınırlı, bozuk gövde boş liste', () => {
  const uzun = Array.from({ length: 80 }, (_, i) => `- madde ${i} ${'x'.repeat(2000)}`).join('\n');
  const notlar = notMaddeleri(uzun);
  assert.ok(notlar.length <= 30);
  assert.ok(notlar.every((n) => n.baslik.length <= 800));
  assert.deepEqual(notMaddeleri(null), []);
  assert.deepEqual(notMaddeleri({ html: '<b>' }), []);
});

test('yalnız yönetici başlatabilir; eczacı/kasiyer 403, farklı köken 403', async () => {
  assert.equal((await kasiyer.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' })).status, 403);
  assert.equal((await eczaci.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' })).status, 403);
  assert.equal((await admin.post('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' })).status, 403, 'Origin olmadan başlamaz');
  assert.equal((await admin.post('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' }, { Origin: 'https://kotu.ornek' })).status, 403);
  assert.equal((await admin.onay('/api/sistem/guncelleme/baslat', {})).status, 400);
  assert.equal(sonBaslatma(), undefined);
});

test('başarılı akış: indir, SHA-256 doğrula, yedek al, sessiz kurulumu başlat; açılışta geçmişe yazılır', async () => {
  const r = await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' });
  assert.equal(r.status, 202, JSON.stringify(r.data));
  await G.sonIslem();
  const b = sonBaslatma();
  assert.ok(b, 'kurulum başlatılmalı');
  assert.equal(b.tur, 'sihirbaz');
  assert.ok(cagrilar.indexOf('yedek') < cagrilar.findIndex((c) => c && c.baslatildi), 'yedek kurulumdan önce alınır');
  assert.deepEqual(fs.readFileSync(b.kurulumDosyasi), KURULUM);
  assert.ok(cagrilar.every((c) => typeof c !== 'string' || c === 'yedek' || /^https:\/\/(api\.github\.com|github\.com|objects\.githubusercontent\.com)\//.test(c)));
  let d = (await admin.get('/api/sistem/guncelleme')).data;
  assert.equal(d.islem.asama, 'yeniden_basliyor');
  assert.equal(d.bekleyen.yeni, 'v2.10.0');
  assert.equal((await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' })).status, 409, 'ikinci güncelleme başlamaz');

  // Kurulum bitti, sunucu yeni sürümle açıldı.
  fs.writeFileSync(path.join(b.klasor, 'sonuc.txt'), '0\r\n');
  yerel = { ...yerel, etiket: 'v2.10.0' };
  G.bekleyeniSonuclandir();
  d = (await admin.get('/api/sistem/guncelleme')).data;
  assert.equal(d.bekleyen, null);
  assert.equal(d.gecmis[0].sonuc, 'basarili');
  assert.equal(d.gecmis[0].eski, 'v2.9.0');
  assert.equal(d.gecmis[0].yeni, 'v2.10.0');
  assert.equal(d.gecmis[0].kullanici, 'admin');
  assert.deepEqual(geciciKlasorler(), [], 'geçici klasör temizlenir');
});

test('yanlış SHA-256: dosya silinir, kurulum başlatılmaz, geçmişe başarısız yazılır', async () => {
  kur({ fetchFn: sahteGithub({ ozet: 'b'.repeat(64) }) });
  assert.equal((await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' })).status, 202);
  await G.sonIslem();
  assert.equal(sonBaslatma(), undefined);
  assert.ok(!cagrilar.includes('yedek'));
  assert.deepEqual(geciciKlasorler(), []);
  const d = (await admin.get('/api/sistem/guncelleme')).data;
  assert.equal(d.islem.asama, 'hata');
  assert.match(d.islem.mesaj, /SHA-256/);
  assert.equal(d.gecmis[0].sonuc, 'basarisiz');
});

test('boyutu farklı dosya ve izin verilmeyen yönlendirme reddedilir', async () => {
  kur({ fetchFn: sahteGithub({ icerik: Buffer.concat([KURULUM, Buffer.from('fazla')]) }) });
  await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' });
  await G.sonIslem();
  assert.equal(sonBaslatma(), undefined);

  G.sifirla();
  cagrilar = [];
  kur({ fetchFn: sahteGithub({ yonlendir: 'https://kotu.ornek.com' }) });
  await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' });
  await G.sonIslem();
  assert.equal(sonBaslatma(), undefined);
  assert.ok(!cagrilar.some((c) => typeof c === 'string' && c.includes('kotu.ornek')), 'izinsiz adrese istek gönderilmez');
  assert.match((await admin.get('/api/sistem/guncelleme')).data.islem.mesaj, /izin verilmeyen/);
});

test('indirme adresi denetimi: yalnız https, sabit depo ve GitHub varlık sunucuları', () => {
  const { adresDenetle } = G._ic;
  assert.ok(adresDenetle(DEPO + 'v2.10.0/Eczam-Kurulum.exe', true));
  assert.ok(adresDenetle('https://objects.githubusercontent.com/github-production-release-asset/1', false));
  for (const [adres, ilk] of [
    ['http://github.com/Bluetwinklez/eczane-etiket/releases/download/v1.0.0/x', true],
    ['https://github.com/baskasi/eczane-etiket/releases/download/v1.0.0/x', true],
    ['https://github.com/baskasi/depo/releases/download/v1.0.0/x', false],
    ['https://objects.githubusercontent.com/x', true],
    ['https://kotu.ornek/x', false],
    ['https://user:pw@objects.githubusercontent.com/x', false],
    ['https://objects.githubusercontent.com:8443/x', false],
    ['bozuk adres', false]
  ]) {
    assert.throws(() => adresDenetle(adres, ilk), G.GuncellemeHatasi, adres);
  }
});

test('eski ya da aynı sürüme güncelleme reddedilir', async () => {
  for (const etiket of ['v2.9.0', 'v2.8.5', 'v1.99.99']) {
    G.sifirla();
    kur({ fetchFn: sahteGithub({ etiket }) });
    const r = await admin.onay('/api/sistem/guncelleme/baslat', { hedef: etiket });
    assert.equal(r.status, 409, etiket);
    assert.equal(r.data.kod, 'yeni_surum_yok');
  }
  assert.equal(sonBaslatma(), undefined);
});

test('pencerede görülen sürüm değiştiyse ya da yedek doğrulanamazsa durur', async () => {
  const r = await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.9.5' });
  assert.equal(r.status, 409);
  assert.equal(r.data.kod, 'hedef_degisti');

  kur({ yedekAl: async () => ({ basarili: false, hata: 'bütünlük denetimi geçmedi' }) });
  assert.equal((await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' })).status, 202);
  await G.sonIslem();
  assert.equal(sonBaslatma(), undefined);
  assert.match((await admin.get('/api/sistem/guncelleme')).data.islem.mesaj, /yedeği doğrulanamadı/);
  assert.deepEqual(geciciKlasorler(), []);
});

test('GitHub hatasında program çalışmaya devam eder, son hata saklanır, bilinen yeni sürüm kaybolmaz', async () => {
  kur({ fetchFn: sahteGithub({ apiHata: true }) });
  let d = (await admin.get('/api/sistem/guncelleme')).data;
  assert.equal(d.durum, 'kontrol_edilemedi');
  assert.ok(d.son_hata);
  assert.equal((await fetch(sunucu.base + '/api/health')).status, 200);
  assert.equal((await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' })).status, 502);

  G.sifirla();
  kur();
  await G.kontrolEt();
  kur({ fetchFn: sahteGithub({ apiHata: true }) });
  G.ayarla({ simdi: () => Date.now() + 120000 });
  d = (await admin.onay('/api/sistem/guncelleme/kontrol', {})).data;
  assert.equal(d.durum, 'yeni_surum_var');
  assert.ok(d.son_hata);
});

test('elle kontrol dakikada bir GitHub\'a gider; önbellek dosyası yeniden açılışta okunur', async () => {
  const dosya = path.join(geciciKok, 'guncelleme-durumu.json');
  kur({ onbellekDosyasi: dosya });
  await eczaci.onay('/api/sistem/guncelleme/kontrol', {});
  await eczaci.onay('/api/sistem/guncelleme/kontrol', {});
  assert.equal(cagrilar.filter((c) => typeof c === 'string' && c.startsWith('https://api.github.com/')).length, 1);
  assert.equal(JSON.parse(fs.readFileSync(dosya, 'utf8')).sonuc.uzak.etiket, 'v2.10.0');
  G.sifirla();
  cagrilar = [];
  kur({ onbellekDosyasi: dosya });
  assert.equal((await admin.get('/api/sistem/guncelleme')).data.uzak.etiket, 'v2.10.0');
  assert.equal(cagrilar.length, 0);
});

test('kurulum sonuç vermezse ya da sürüm değişmezse başarısız yazılır', async () => {
  await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' });
  await G.sonIslem();
  const b = sonBaslatma();
  fs.writeFileSync(path.join(b.klasor, 'sonuc.txt'), '7');
  G.bekleyeniSonuclandir();
  const d = (await admin.get('/api/sistem/guncelleme')).data;
  assert.equal(d.gecmis[0].sonuc, 'basarisiz');
  assert.match(d.gecmis[0].aciklama, /çıkış kodu 7/);
});

test('git kurulumu: eczam-guncelle.bat arka planda sessiz kipte tetiklenir', async () => {
  yerel = { surum: '2.9.0', commit: COMMIT, kisa: 'aaaaaaa', kurulum: 'git', etiket: null };
  const yeni = 'b'.repeat(40);
  kur({ fetchFn: async (adres) => {
    cagrilar.push(adres);
    return new Response(JSON.stringify({ sha: yeni, commit: { message: 'Yeni özellik\n\nayrıntı', committer: { date: '2026-12-10T10:00:00Z' } } }), { status: 200 });
  } });
  const d = (await admin.get('/api/sistem/guncelleme')).data;
  assert.equal(d.kurulum_turu, 'git');
  assert.deepEqual(d.uzak.notlar, [{ baslik: 'Yeni özellik', alt: [] }]);
  assert.equal((await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'bbbbbbb' })).status, 202);
  await G.sonIslem();
  assert.equal(sonBaslatma().tur, 'git');
  assert.ok(cagrilar.includes('yedek'));
  fs.writeFileSync(path.join(sonBaslatma().klasor, 'sonuc.txt'), '0');
  yerel = { ...yerel, commit: yeni, kisa: 'bbbbbbb' };
  G.bekleyeniSonuclandir();
  assert.equal((await admin.get('/api/sistem/guncelleme')).data.gecmis[0].sonuc, 'basarili');
});

test('Windows dışında ya da kurulum türü bilinmiyorsa tek tıkla güncelleme yok', async () => {
  kur({ platform: 'linux' });
  assert.equal((await admin.get('/api/sistem/guncelleme')).data.guncellenebilir, false);
  assert.equal((await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' })).data.kod, 'platform');
  kur({ platform: 'win32' });
  yerel = { surum: '2.9.0', commit: null, kisa: null, kurulum: null, etiket: null };
  assert.equal((await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' })).data.kod, 'kurulum_bilinmiyor');
});

test('özet dosyası ve başlatıcı yolu denetimi', () => {
  const { ozetCoz, guvenliYol } = G._ic;
  assert.equal(ozetCoz(`\uFEFF${OZET.toUpperCase()}  Eczam-Kurulum.exe\r\n`), OZET);
  assert.equal(ozetCoz(OZET), OZET);
  assert.throws(() => ozetCoz(`${OZET}  Baska.exe`));
  assert.throws(() => ozetCoz('kisa'));
  assert.throws(() => guvenliYol('C:\\Users\\a"b\\x.exe'));
  assert.throws(() => guvenliYol('C:\\Users\\%TEMP%\\x.exe'));
  assert.throws(() => guvenliYol('goreli\\yol'));
  assert.equal(guvenliYol(path.resolve('Eczam Kurulum')), path.resolve('Eczam Kurulum'));
});

test('arayüz: notlar textContent ile yazılır, rozet kasiyere gösterilmez; bat sessiz kipi tuş beklemez', () => {
  const kaynak = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'sistemAraclari.js'), 'utf8');
  const blok = kaynak.slice(kaynak.indexOf('const Guncelleme'));
  assert.match(blok, /\['admin', 'eczaci'\]\.includes/);
  assert.match(blok, /rol === 'admin'/);
  assert.ok(!/innerHTML\s*=\s*[^;]*m\.baslik/.test(blok), 'notlar innerHTML ile yazılmaz');
  const bat = fs.readFileSync(path.join(__dirname, '..', '..', 'kurulum', 'eczam-guncelle.bat'), 'utf8');
  assert.match(bat, /if \/i "%~1"=="sessiz" set "SESSIZ=1"/);
  assert.match(bat, /if not defined SESSIZ pause/);
  assert.match(bat, /:sihirbaz\r\nif defined SESSIZ exit \/b 1/);
  const mobil = fs.readFileSync(path.join(__dirname, '..', 'public', 'mobil', 'mobil.js'), 'utf8');
  assert.match(mobil, /Eczam güncellendi/);
  assert.ok(!mobil.includes('/api/sistem/guncelleme/baslat'), 'telefondan güncelleme başlatılamaz');
});

test('varsayılan yedek: mevcut yedek işlevi yedek alır ve doğrular', async () => {
  const onceki = process.env.ECZANEM_YEDEK_DIZINI;
  process.env.ECZANEM_YEDEK_DIZINI = path.join(geciciKok, 'yedekler');
  try {
    const sonuc = await G._ic.varsayilanYedek();
    assert.equal(sonuc.basarili, true, sonuc.hata);
    assert.ok(fs.existsSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, sonuc.dosya)));
  } finally {
    if (onceki === undefined) delete process.env.ECZANEM_YEDEK_DIZINI;
    else process.env.ECZANEM_YEDEK_DIZINI = onceki;
  }
});

test('kurulum bitip sürüm değiştiyse boş ya da eksik sonuc.txt başarılı sayılır', async () => {
  for (const icerik of ['', null]) {
    ayarYaz('guncelleme_bekleyen', '');
    cagrilar = [];
    yerel = { ...yerel, etiket: 'v2.9.0' };
    await admin.onay('/api/sistem/guncelleme/baslat', { hedef: 'v2.10.0' });
    await G.sonIslem();
    const b = sonBaslatma();
    if (icerik !== null) fs.writeFileSync(path.join(b.klasor, 'sonuc.txt'), icerik);
    yerel = { ...yerel, etiket: 'v2.10.0' };
    G.bekleyeniSonuclandir();
    const d = (await admin.get('/api/sistem/guncelleme')).data;
    assert.equal(d.bekleyen, null);
    assert.equal(d.gecmis[0].sonuc, 'basarili', String(icerik));
    G.sifirla();
    kur();
  }
});

test('güncelleme betiği: çıkış kodu güvenle yazılır, sunucu beklemeli yeniden açılır', () => {
  const klasor = path.join(geciciKok, 'eczam-guncelleme-x');
  const kok = path.join(geciciKok, 'kok');
  const betik = G._ic.guncelleBetigi({ tur: 'sihirbaz', klasor, kurulumDosyasi: path.join(klasor, 'Eczam-Kurulum.exe'), kok });
  assert.ok(!/%ERRORLEVEL%>/.test(betik), '"echo 0>dosya" tanıtıcı yönlendirmesi olur, dosya boş kalır');
  assert.match(betik, /set "KOD=%ERRORLEVEL%"\r\n>".*sonuc\.txt\.yeni" echo %KOD%\r\nmove \/y ".*sonuc\.txt\.yeni" ".*sonuc\.txt" >nul\r\n/);
  assert.match(betik, /\/VERYSILENT \/SUPPRESSMSGBOXES \/NORESTART \/NOCLOSEAPPLICATIONS/);
  assert.match(betik, /eczam-gizli-baslat\.vbs" bekle\r\n$/);
  const git = G._ic.guncelleBetigi({ tur: 'git', klasor, kok });
  assert.match(git, /eczam-guncelle\.bat" sessiz\r\nset "KOD=%ERRORLEVEL%"/);
  assert.ok(!git.includes('gizli-baslat'), 'git betiği sunucuyu kendisi açar');
});

test('güncelleme sunucunun süreç ağacından bağımsız (WMI) başlatılır; olmazsa wscript yedek yolu', async () => {
  const klasor = fs.mkdtempSync(path.join(geciciKok, 'eczam-guncelleme-'));
  const kok = path.join(geciciKok, 'kok');
  const secenek = { tur: 'sihirbaz', klasor, kurulumDosyasi: path.join(klasor, 'Eczam-Kurulum.exe'), kok };
  const calisan = [];
  const yol = await G._ic.varsayilanBaslatici(secenek, {
    calistirFn: async (dosya, args, sec) => { calisan.push({ dosya, args, sec }); },
    spawnFn: () => assert.fail('WMI başarılıyken yedek yol kullanılmaz')
  });
  assert.equal(yol, 'wmi');
  assert.match(calisan[0].dosya, /powershell\.exe$/i);
  assert.ok(calisan[0].args.includes(G._ic.WMI_BETIGI));
  assert.match(G._ic.WMI_BETIGI, /\[wmiclass\]'Win32_Process'\)\.Create\(/);
  assert.match(G._ic.WMI_BETIGI, /ShowWindow = 0/);
  const betik = path.join(klasor, 'guncelle.cmd');
  assert.equal(calisan[0].sec.env.GUNCELLEME_KOMUTU.endsWith(` /d /c ""${betik}""`), true);
  assert.equal(calisan[0].sec.env.GUNCELLEME_KLASORU, klasor);
  assert.ok(!Object.keys(calisan[0].sec.env).some((ad) => ad === 'ECZAM_ENV'));
  assert.equal(fs.readFileSync(betik, 'utf8'), G._ic.guncelleBetigi(secenek));

  const klasor2 = fs.mkdtempSync(path.join(geciciKok, 'eczam-guncelleme-'));
  let ayrik;
  const yol2 = await G._ic.varsayilanBaslatici({ ...secenek, klasor: klasor2 }, {
    calistirFn: async () => { throw new Error('WMI yok'); },
    spawnFn: (dosya, args) => { ayrik = { dosya, args }; }
  });
  assert.equal(yol2, 'wscript');
  assert.match(ayrik.dosya, /wscript\.exe$/i);
  const vbs = fs.readFileSync(path.join(klasor2, 'baslat.vbs'));
  assert.deepEqual([...vbs.subarray(0, 2)], [0xff, 0xfe], 'Türkçe yollar için BOM\'lu UTF-16');
  assert.match(vbs.toString('utf16le'), /\.Run """.*cmd\.exe"" \/d \/c """".*guncelle\.cmd""""", 0, False/);
});

test('güncelleme betiği gerçek cmd ile çıkış kodunu yazar ve başlatıcıyı "bekle" ile çağırır',
  { skip: process.platform !== 'win32', timeout: 30000 }, () => {
    const { execFileSync } = require('node:child_process');
    const klasor = fs.mkdtempSync(path.join(geciciKok, 'eczam-guncelleme-'));
    const kok = fs.mkdtempSync(path.join(geciciKok, 'kök '));
    fs.mkdirSync(path.join(kok, 'kurulum'));
    const isaret = path.join(kok, 'isaret.txt');
    fs.writeFileSync(path.join(kok, 'kurulum', 'eczam-gizli-baslat.vbs'), '\ufeff' +
      `Set f = CreateObject("Scripting.FileSystemObject").CreateTextFile("${isaret}")\r\nf.WriteLine WScript.Arguments(0)\r\nf.Close\r\n`, 'utf16le');
    // whoami bilinmeyen seçenekle 1 döner: eski "echo %ERRORLEVEL%>dosya" burada sayı yazmıyordu.
    const kurulumDosyasi = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe');
    const betik = path.join(klasor, 'guncelle.cmd');
    fs.writeFileSync(betik, G._ic.guncelleBetigi({ tur: 'sihirbaz', klasor, kurulumDosyasi, kok }));
    execFileSync('cmd.exe', ['/d', '/c', betik], { cwd: klasor, windowsHide: true, stdio: 'ignore' });
    assert.equal(fs.readFileSync(path.join(klasor, 'sonuc.txt'), 'utf8').trim(), '1');
    assert.equal(fs.existsSync(path.join(klasor, 'sonuc.txt.yeni')), false);
    assert.equal(fs.readFileSync(isaret, 'utf8').trim(), 'bekle');
  });
