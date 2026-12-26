// Şifresini unutan yönetici için komut satırı betiği: geçici bir veritabanında, sunucu açıkken ayrı süreçte çalışır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const dizin = fs.mkdtempSync(path.join(os.tmpdir(), "eczam şifre 'ş' "));
const vtYolu = path.join(dizin, 'eczane.db');
process.env.ECZANEM_DB_PATH = vtYolu;
const { db, SEMA_SURUMU } = require('../server/db'); // helpers bellek içi yola geçmeden önce dosyayı açar
const { sunucuBaslat, istemci, girisliIstemci } = require('./helpers');
const { sifreKuraliHatasi } = require('../server/auth');
const { sifreUret } = require('../server/yoneticiSifreSifirla');

const kok = path.join(__dirname, '..', '..');
const betik = path.join(kok, 'web', 'server', 'yoneticiSifreSifirla.js');
const SIFRE = /tek kullanımlık şifre: (\S+)/;

let sunucu;
test.before(async () => { sunucu = await sunucuBaslat(); });
test.after(async () => {
  await sunucu.kapat();
  db.close();
  fs.rmSync(dizin, { recursive: true, force: true });
});

function calistir(args, { yol = vtYolu, girdi } = {}) {
  return new Promise((tamam, hata) => {
    const surec = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', betik, ...args], {
      env: { ...process.env, ECZANEM_DB_PATH: yol }, windowsHide: true
    });
    let cikti = '', hataCiktisi = '';
    surec.stdout.setEncoding('utf8').on('data', (d) => { cikti += d; });
    surec.stderr.setEncoding('utf8').on('data', (d) => { hataCiktisi += d; });
    surec.on('error', hata);
    surec.on('close', (kod) => tamam({ kod, cikti, hata: hataCiktisi }));
    surec.stdin.end(girdi ?? '');
  });
}
const hesap = (ad) => db.prepare('SELECT * FROM kullanicilar WHERE kullanici_adi = ?').get(ad);
const kayitlar = () => db.prepare("SELECT * FROM islem_kayitlari WHERE yol = 'komut:yonetici-sifre-sifirla'").all();

test('sunucu açıkken: yeni şifre çalışır ve değiştirilmesi istenir, eski şifre ve oturumlar kapanır', async () => {
  const eski = await girisliIstemci(sunucu.base, 'admin');
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const once = hesap('admin');
  db.prepare("INSERT INTO mobil_cihazlar (kullanici_id, ad, anahtar_ozet, kod, durum) VALUES (?, 'Deneme telefonu', 'deneme-ozet', '000000', 'onaylandi')").run(once.id);
  assert.equal((await eski.get('/api/auth/me')).status, 200);

  const r = await calistir(['admin']);
  assert.equal(r.kod, 0, r.hata);
  const sifre = SIFRE.exec(r.cikti)[1];
  assert.equal(r.cikti.split(sifre).length, 2, 'şifre bir kez yazılır');
  assert.equal(sifreKuraliHatasi(sifre), null);
  assert.equal(r.hata, '');

  assert.equal((await eski.get('/api/auth/me')).status, 401);
  assert.equal((await eczaci.get('/api/auth/me')).status, 200, 'başka kullanıcının oturumu sürer');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM mobil_cihazlar WHERE kullanici_id = ?').get(once.id).n, 0, 'eşleşmiş telefon yeniden onay ister');
  assert.equal((await istemci(sunucu.base).girisYap('admin', 'adminYeni2026')).status, 401);
  const yeni = istemci(sunucu.base);
  const giris = await yeni.girisYap('admin', sifre);
  assert.equal(giris.status, 200);
  assert.equal(Boolean(giris.data.user.sifre_degistirilmeli), true);
  assert.equal((await yeni.get('/api/kullanicilar')).status, 403, 'şifre değişmeden yönetim ekranı açılmaz');
  assert.equal((await yeni.post('/api/auth/sifre-degistir', { mevcut_sifre: sifre, yeni_sifre: 'adminYeni2027' })).status, 200);
  assert.equal((await yeni.get('/api/kullanicilar')).status, 200);

  const [kayit, ...fazla] = kayitlar();
  assert.equal(fazla.length, 0);
  assert.deepEqual([kayit.kullanici_adi, kayit.kaynak, kayit.kayit_id, kayit.durum_kodu], ['admin', 'kullanicilar', String(once.id), 200]);
  assert.equal(JSON.parse(kayit.detay).kapatilan_oturum, 1);

  // Şifre düz yazıyla veritabanının hiçbir dosyasında ve klasörde kalmaz
  // Ayrı süreçte okunur: Linux'ta dosyayı bu süreçte açıp kapatmak SQLite'ın buradaki kilitlerini düşürür
  const bulunan = execFileSync(process.execPath, ['-e', `
    const fs = require('node:fs'), path = require('node:path');
    const [dizin, sifre] = process.argv.slice(1);
    const dosyalar = fs.readdirSync(dizin, { recursive: true }).map((ad) => path.join(dizin, ad)).filter((d) => fs.statSync(d).isFile());
    console.log(JSON.stringify({ sayi: dosyalar.length, iceren: dosyalar.filter((d) => fs.readFileSync(d).includes(sifre)) }));
  `, dizin, sifre], { encoding: 'utf8', windowsHide: true });
  const { sayi, iceren } = JSON.parse(bulunan);
  assert.ok(sayi >= 1);
  assert.deepEqual(iceren, []);
});

test('giriş denemesi sınırı betikle sıfırlanmaz', async () => {
  const c = istemci(sunucu.base);
  let son;
  for (let i = 0; i < 6; i++) son = await c.girisYap('admin', 'yanlisSifre1');
  assert.equal(son.status, 429);
  const r = await calistir(['admin']);
  assert.equal(r.kod, 0, r.hata);
  assert.equal((await c.girisYap('admin', SIFRE.exec(r.cikti)[1])).status, 429);
});

test('olmayan, yönetici olmayan ve kapalı hesap açık mesajla reddedilir; hiçbir şey değişmez', async () => {
  const { sifre_hash, sifre_salt, sube_id } = hesap('admin');
  db.prepare("INSERT INTO kullanicilar (kullanici_adi, sifre_hash, sifre_salt, ad_soyad, rol, sube_id, aktif) VALUES ('kapali', ?, ?, 'Kapalı Hesap', 'admin', ?, 0)")
    .run(sifre_hash, sifre_salt, sube_id);
  const once = db.prepare('SELECT * FROM kullanicilar ORDER BY id').all();
  const kayitSayisi = kayitlar().length;
  for (const [args, mesaj] of [
    [['yok-boyle'], /adında bir kullanıcı yok/], [['eczaci'], /yönetici değil/], [['kapali'], /hesabı kapalı/],
    [[], /Kullanıcı adı yazılmadı/], [['admin', 'KendiSifrem1'], /Yalnız kullanıcı adını yazın/]
  ]) {
    const r = await calistir(args);
    assert.equal(r.kod, 1, args.join(' '));
    assert.match(r.hata, mesaj);
    assert.match(r.hata, /^Şifre değiştirilmedi\./);
    assert.doesNotMatch(r.cikti, SIFRE);
  }
  assert.deepEqual(db.prepare('SELECT * FROM kullanicilar ORDER BY id').all(), once);
  assert.equal(kayitlar().length, kayitSayisi);
});

test('kullanıcı adı sorulduğunda klavyeden de yazılır', async () => {
  const r = await calistir([], { girdi: 'admin\n' });
  assert.equal(r.kod, 0, r.hata);
  assert.match(r.cikti, SIFRE);
});

test('olmayan veritabanı oluşturulmaz, başka sürümdeki veritabanına dokunulmaz', async () => {
  const yok = path.join(dizin, 'yok', 'eczane.db');
  const r = await calistir(['admin'], { yol: yok });
  assert.equal(r.kod, 1);
  assert.match(r.hata, /veritabanı bulunamadı/);
  assert.equal(fs.existsSync(path.dirname(yok)), false);

  const eskiYol = path.join(dizin, 'eski.db');
  const eski = new DatabaseSync(eskiYol);
  eski.exec(`CREATE TABLE deneme (id INTEGER); PRAGMA user_version = ${SEMA_SURUMU - 1}`);
  eski.close();
  const e = await calistir(['admin'], { yol: eskiYol });
  assert.equal(e.kod, 1);
  assert.match(e.hata, /sürümüyle uyuşmuyor/);
  const bak = new DatabaseSync(eskiYol, { readOnly: true });
  assert.deepEqual(bak.prepare('SELECT name FROM sqlite_schema').all().map((x) => x.name), ['deneme']);
  bak.close();
});

test('üretilen şifreler kurala uyar ve yinelenmez', () => {
  const sifreler = Array.from({ length: 500 }, () => sifreUret(sifreKuraliHatasi));
  assert.equal(new Set(sifreler).size, 500);
  assert.ok(sifreler.every((s) => s.length === 16 && sifreKuraliHatasi(s) === null));
});

test('betik sunucuya bağlı değildir ve kurulum paketine girer', () => {
  const sunucuKlasoru = path.join(kok, 'web', 'server');
  for (const ad of fs.readdirSync(sunucuKlasoru, { recursive: true }).filter((a) => a.endsWith('.js') && a !== 'yoneticiSifreSifirla.js')) {
    assert.ok(!fs.readFileSync(path.join(sunucuKlasoru, ad), 'utf8').includes('yoneticiSifreSifirla'), ad);
  }
  const kurulum = (ad) => fs.readFileSync(path.join(kok, 'kurulum', ad), 'utf8');
  const bat = kurulum('eczam-yonetici-sifre.bat');
  assert.ok(!/[^\r]\n/.test(bat), 'CRLF satır sonu');
  assert.match(bat, /server\\yoneticiSifreSifirla\.js/);
  assert.match(kurulum('sihirbaz/paket-hazirla.ps1'), /'eczam-yonetici-sifre\.bat'/);
  assert.match(kurulum('sihirbaz/eczam.iss'), /kurulum\\eczam-yonetici-sifre\.bat"/);
});
