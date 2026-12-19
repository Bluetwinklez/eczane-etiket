const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const kurulumKlasoru = path.join(__dirname, '..', '..', 'kurulum');
const oku = (ad) => fs.readFileSync(path.join(kurulumKlasoru, ad), 'utf8');
const windows = process.platform === 'win32';
const bekle = (ms) => new Promise((tamam) => setTimeout(tamam, ms));

test('üç betikte de port önceliği ortam, dosya ve varsayılan sırasındadır', { skip: !windows }, (t) => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'Eczam ölçüm ! & '));
  t.after(() => fs.rmSync(dizin, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dizin, 'kurulum'));
  fs.mkdirSync(path.join(dizin, 'web'));
  const ayar = path.join(dizin, 'web', 'ayar.txt');
  for (const ad of ['sunucu', 'baslat', 'durdur']) {
    // Yalnızca port seçimini çalıştır. Tarayıcı, sunucu ve durdurma komutlarına geçme.
    const bas = oku('eczam-' + ad + '.bat').match(/^[\s\S]*?if not defined HTTPS_PORT set "HTTPS_PORT=3443"/)[0];
    assert.ok(bas.includes('%~dp0..\\web\\.env'));
    fs.writeFileSync(path.join(dizin, 'kurulum', 'dene.bat'),
      bas.replaceAll('.env', 'ayar.txt') + '\r\necho %PORT% %HTTPS_PORT%\r\n');
    const okuPort = (PORT = '', HTTPS_PORT = '') => execFileSync('cmd.exe', ['/d', '/c', 'kurulum\\dene.bat'], {
      cwd: dizin, env: { ...process.env, PORT, HTTPS_PORT }, encoding: 'utf8', windowsHide: true,
    }).trim();
    assert.equal(okuPort(), '3000 3443', ad);
    fs.writeFileSync(ayar, '# PORT=9999\nPORT=123 & echo hata\n PORT = "3010" # yorum\nHTTPS_PORT = \'3456\'\n');
    assert.equal(okuPort(), '3010 3456', ad);
    assert.equal(okuPort('3020'), '3020 3456', ad);
    assert.equal(okuPort('', '3555'), '3010 3555', ad);
    fs.unlinkSync(ayar);
  }
});

test('sunucu başlatıcısı kilitle tek örnek çalışır ve artan sınırlı bekleme kullanır', () => {
  const bat = oku('eczam-sunucu.bat');
  assert.match(bat, /9>>"data\\sunucu\.kilit"/, 'kilit dosyası açık tutulmalı');
  assert.doesNotMatch(bat, /timeout \/t 5/, 'sabit 5 sn bekleme kalmamalı');
  assert.match(bat, /set \/a bekle\*=2/, 'bekleme her çöküşte ikiye katlanmalı');
  assert.match(bat, /if %bekle% GTR 30 set \/a bekle=30/, 'bekleme 30 sn ile sınırlı olmalı');
  assert.match(bat, /if %ardisik% GEQ 10 goto vazgec/, 'art arda çöküşte yeniden deneme sınırlı olmalı');
  assert.match(bat, /api\/health/, 'başka bir sağlıklı sunucu varsa ikinci süreç açılmamalı');
});

test('durdurma betiği en çok 4 sn bekler ve başlatıcı kilidinin bırakılmasını bekler', () => {
  const bat = oku('eczam-durdur.bat');
  assert.match(bat, /\$i -lt 16/);
  assert.match(bat, /Milliseconds 250/);
  assert.match(bat, /sunucu\.kilit/);
  assert.match(bat, /node\.exe/, 'zorla kapatma yalnızca node.exe sürecine uygulanmalı');
  assert.match(bat, /:%PORT% \.\*LISTENING/, 'port PORT ortam değişkeninden gelmeli');
});

test('gizli başlatıcı ve kısayol betiği kilitliyken ikinci süreç açmaz', () => {
  const vbs = oku('eczam-gizli-baslat.vbs');
  assert.match(vbs, /sunucu\.kilit/);
  assert.match(vbs, /WScript\.Quit 0/);
  assert.match(oku('eczam-baslat.bat'), /PORT=3000/);
});

test('panel kurulumunda oturumsuz açılış seçeneği varsayılan olarak işaretlidir', () => {
  const sihirbaz = oku('sihirbaz/eczam.iss');
  const secenek = sihirbaz.split(/\r?\n/).find((satir) => satir.startsWith('Name: "acilis";'));
  assert.ok(secenek);
  assert.match(secenek, /Bilgisayar açılınca, oturum açılmadan Eczam sunucusunu başlat/);
  assert.match(secenek, /Components: panel/);
  assert.doesNotMatch(secenek, /Flags:/);
});

test('Windows açılış görevi sınırlı yetkiyle mevcut tek süreçli sunucu başlatıcısını çalıştırır', () => {
  const sihirbaz = oku('sihirbaz/eczam.iss');
  assert.match(sihirbaz, /Triggers\.Create\(8\)/);
  assert.match(sihirbaz, /Principal\.LogonType = 2/);
  assert.match(sihirbaz, /Principal\.RunLevel = 0/);
  assert.match(sihirbaz, /RegisterTaskDefinition\(\$name, \$definition, 6, \$sid, \$null, 2, \$acl\)/);
  assert.match(sihirbaz, /\/d \/v:off \/c \.\\eczam-sunucu\.bat/);
  assert.match(sihirbaz, /MultipleInstances = 2/);
  assert.match(sihirbaz, /ExecutionTimeLimit = ''PT0S''/);
  assert.doesNotMatch(sihirbaz, /Name: "\{userstartup\}/);
  assert.match(sihirbaz, /DeleteFile\(EskiKisayol\)/);
});

test('açılış seçimini kaldırmak ve programı kaldırmak zamanlanmış görevi siler', () => {
  const sihirbaz = oku('sihirbaz/eczam.iss');
  assert.match(sihirbaz, /OturumsuzAcilis := WizardIsComponentSelected\('panel'\) and WizardIsTaskSelected\('acilis'\)/);
  assert.match(sihirbaz, /AcilisGoreviniAyarla\(OturumsuzAcilis, WizardSilent\(\)\)/);
  assert.match(sihirbaz, /else\s+Komut := Komut \+ 'if \(\$task\) \{ \$folder\.DeleteTask\(\$name, 0\)/);
  assert.match(sihirbaz, /usUninstall then\s+if not AcilisGoreviniAyarla\(False, UninstallSilent\(\)\)/);
});

// Gerçek betikleri geçici bir klasörde, sahte bir sunucu betiğiyle dener (yalnızca Windows).
function geciciKurulum(sunucuKodu) {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-baslatma-test-'));
  fs.mkdirSync(path.join(dizin, 'kurulum'));
  fs.mkdirSync(path.join(dizin, 'web', 'server'), { recursive: true });
  fs.mkdirSync(path.join(dizin, 'web', 'data'));
  for (const ad of ['eczam-sunucu.bat', 'eczam-durdur.bat']) {
    fs.copyFileSync(path.join(kurulumKlasoru, ad), path.join(dizin, 'kurulum', ad));
  }
  fs.writeFileSync(path.join(dizin, 'web', 'server', 'index.js'), sunucuKodu);
  return dizin;
}

function sunucuBatiBaslat(dizin) {
  return spawn('cmd.exe', ['/d', '/c', path.join(dizin, 'kurulum', 'eczam-sunucu.bat')], {
    env: { ...process.env, PORT: '39177' },
    stdio: 'ignore',
    windowsHide: true,
  });
}

const cikisBekle = (surec) => new Promise((tamam) => surec.once('exit', tamam));

test('ikinci başlatma aynı anda çalışmaz: tek sunucu süreci', { skip: !windows, timeout: 30000 }, async (t) => {
  const dizin = geciciKurulum(`
    const fs = require('node:fs');
    fs.appendFileSync('data/acilis.txt', process.pid + '\\n');
    setInterval(() => {
      let istek = '';
      try { istek = fs.readFileSync('data/durdur.bayrak', 'utf8').trim(); } catch {}
      if (istek === 'dur') process.exit(0);
    }, 100);
  `);
  const ilk = sunucuBatiBaslat(dizin);
  t.after(() => { ilk.kill(); fs.rmSync(dizin, { recursive: true, force: true }); });
  await bekle(1500);
  const ikinci = sunucuBatiBaslat(dizin);
  const sonu = await Promise.race([cikisBekle(ikinci).then(() => 'cikti'), bekle(8000).then(() => 'acik')]);
  assert.equal(sonu, 'cikti', 'ikinci başlatıcı kilit yüzünden hemen çıkmalı');
  const acilislar = fs.readFileSync(path.join(dizin, 'web', 'data', 'acilis.txt'), 'utf8').trim().split('\n');
  assert.equal(acilislar.length, 1, 'yalnızca bir sunucu süreci açılmalı');
  fs.writeFileSync(path.join(dizin, 'web', 'data', 'durdur.bayrak'), 'dur');
  await Promise.race([cikisBekle(ilk), bekle(8000)]);
});

test('çöken sunucu 1, 2 sn artan beklemeyle yeniden denenir; bekleme sırasında durdurulabilir',
  { skip: !windows, timeout: 60000 }, async (t) => {
    const dizin = geciciKurulum('process.exit(1);');
    const surec = sunucuBatiBaslat(dizin);
    t.after(() => { surec.kill(); fs.rmSync(dizin, { recursive: true, force: true }); });
    const gunluk = path.join(dizin, 'web', 'data', 'sunucu.log');
    const beklemeler = () => (fs.existsSync(gunluk) ? fs.readFileSync(gunluk, 'utf8') : '')
      .split(/\r?\n/).map((s) => /(\d+) sn sonra yeniden/.exec(s)).filter(Boolean).map((e) => Number(e[1]));
    const sinir = Date.now() + 40000;
    while (beklemeler().length < 2 && Date.now() < sinir) await bekle(300);
    assert.deepEqual(beklemeler().slice(0, 2), [1, 2]);
    const baslangic = Date.now();
    fs.writeFileSync(path.join(dizin, 'web', 'data', 'durdur.bayrak'), 'dur');
    await Promise.race([cikisBekle(surec), bekle(10000)]);
    assert.ok(Date.now() - baslangic < 8000, 'bekleme sırasında bayrak bir saniyelik adımlarla görülmeli');
    assert.equal(surec.exitCode, 0);
  });

test('betiklerin .env yolu değişkeni node ortamına sızmaz (ayar uyarısı olmaz)', () => {
  for (const ad of ['sunucu', 'baslat', 'durdur']) {
    const bat = oku('eczam-' + ad + '.bat');
    assert.ok(!bat.includes('ECZAM_ENV'), ad + ': ECZAM_ önekli yerel değişken sunucuda "tanınmayan ayar" uyarısı verir');
    assert.match(bat, /:portVarsayilan\r\nrem [^\r\n]*\r\nset "ENV_DOSYA="\r\n/, ad);
  }
  const bat = oku('eczam-sunucu.bat');
  assert.ok(bat.indexOf('set "ENV_DOSYA="') < bat.indexOf('server\\index.js'), 'node başlamadan temizlenmeli');
});

test('gizli başlatıcı "bekle" ile kilit bırakılana kadar en çok 60 sn bekler', () => {
  const vbs = oku('eczam-gizli-baslat.vbs');
  assert.match(vbs, /= "bekle"\)/);
  assert.match(vbs, /If Not bekle Or deneme >= 60 Then WScript\.Quit 0/);
  assert.match(vbs, /WScript\.Sleep 1000/);
});

test('yerel .env yolu değişkeni sunucu sürecine geçmez', { skip: !windows }, (t) => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-env-'));
  t.after(() => fs.rmSync(dizin, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dizin, 'kurulum'));
  fs.mkdirSync(path.join(dizin, 'web'));
  fs.writeFileSync(path.join(dizin, 'web', '.env'), 'PORT=3010\n');
  const bas = oku('eczam-sunucu.bat').match(/^[\s\S]*?if not defined HTTPS_PORT set "HTTPS_PORT=3443"/)[0];
  fs.writeFileSync(path.join(dizin, 'kurulum', 'dene.bat'), bas + '\r\necho [%PORT%][%ENV_DOSYA%][%ECZAM_ENV%]\r\n');
  const cikti = execFileSync('cmd.exe', ['/d', '/c', 'kurulum\\dene.bat'], {
    cwd: dizin, env: { ...process.env, PORT: '', HTTPS_PORT: '' }, encoding: 'utf8', windowsHide: true,
  }).trim();
  assert.equal(cikti, '[3010][][]');
});
