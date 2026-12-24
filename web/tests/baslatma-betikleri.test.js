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
  assert.match(bat, /node\\node\.exe/, 'zorla kapatma bu kurulumun sunucusuyla sınırlı olmalı');
  assert.doesNotMatch(bat, /taskkill/, 'porttan bulunan süreç kapatılmamalı');
  assert.match(bat, /\$env:PORT/, 'port PORT ortam değişkeninden gelmeli');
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

// Gerçek süreçlerle durdurma denemeleri. Her deneme boş bir port ve geçici kurulum kullanır; yalnız kendi süreçlerini kapatır.
const OZEL_AD = "Eczam Ölçüm ğüşİ & Ali'nin (x86) ";
// Durdurma bayrağını hiç okumayan (takılmış) sunucu.
const TAKILI = `
  const fs = require('node:fs');
  require('node:net').createServer().listen(Number(process.env.PORT), '127.0.0.1', () => {
    fs.writeFileSync('data/pid.txt', String(process.pid));
  });
`;

async function bosPort() {
  const s = require('node:net').createServer();
  await new Promise((tamam) => s.listen(0, '127.0.0.1', tamam));
  const { port } = s.address();
  await new Promise((tamam) => s.close(tamam));
  return port;
}

const yasiyor = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function ozelKurulum(t) {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), OZEL_AD));
  const dizin = path.join(kok, 'kurulu');
  fs.mkdirSync(path.join(dizin, 'kurulum'), { recursive: true });
  fs.mkdirSync(path.join(dizin, 'web', 'server'), { recursive: true });
  fs.mkdirSync(path.join(dizin, 'web', 'data'));
  for (const ad of ['eczam-sunucu.bat', 'eczam-durdur.bat']) {
    fs.copyFileSync(path.join(kurulumKlasoru, ad), path.join(dizin, 'kurulum', ad));
  }
  fs.writeFileSync(path.join(dizin, 'web', 'server', 'index.js'), TAKILI);
  const surecler = [];
  const pidler = []; // başlatıcının açtığı (torun) süreçler
  t.after(async () => {
    for (const pid of pidler) if (yasiyor(pid)) process.kill(pid);
    for (const s of surecler) {
      if (s.exitCode === null && s.signalCode === null) { s.kill(); await cikisBekle(s); }
    }
    fs.rmSync(kok, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
  });
  return { kok, dizin, surecler, pidler };
}

// Başlat menüsü ve gizli başlatıcı gibi: betik tam yoluyla, tırnak içinde çağrılır.
function batCalistir(bat, port, args = '') {
  return spawn('cmd.exe', ['/d', '/s', '/c', `""${bat}" ${args}"`], {
    env: { ...process.env, PORT: String(port), HTTPS_PORT: String(port) },
    stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
  });
}

async function durdur(dizin, port) {
  const baslangic = Date.now();
  const s = batCalistir(path.join(dizin, 'kurulum', 'eczam-durdur.bat'), port, 'sessiz');
  const kod = await new Promise((tamam) => s.once('exit', tamam));
  return { kod, ms: Date.now() - baslangic };
}

async function dosyaBekle(dosya) {
  const sinir = Date.now() + 20000;
  while (Date.now() < sinir) {
    if (fs.existsSync(dosya) && fs.readFileSync(dosya, 'utf8')) return fs.readFileSync(dosya, 'utf8');
    await bekle(100);
  }
  assert.fail('süreç açılmadı: ' + dosya);
}

test('durdurma: portu tutan başka bir node programı kapatılmaz', { skip: !windows, timeout: 60000 }, async (t) => {
  const { kok, dizin, surecler } = ozelKurulum(t);
  // En zor durum: başka bir klasördeki, yine "server\\index.js" adlı program.
  const baska = path.join(kok, 'baska');
  fs.mkdirSync(path.join(baska, 'server'), { recursive: true });
  fs.mkdirSync(path.join(baska, 'data'));
  fs.writeFileSync(path.join(baska, 'server', 'index.js'), TAKILI);
  const port = await bosPort();
  const yabanci = spawn(process.execPath, ['server\\index.js'], {
    cwd: baska, env: { ...process.env, PORT: String(port) }, stdio: 'ignore', windowsHide: true,
  });
  surecler.push(yabanci);
  await dosyaBekle(path.join(baska, 'data', 'pid.txt'));
  const { kod } = await durdur(dizin, port);
  assert.equal(yasiyor(yabanci.pid), true, 'başka programın süreci yaşamalı');
  assert.equal(kod, 0, 'başka program portu tutuyor diye güncelleme başarısız olmamalı');
});

test('durdurma: Eczam çalışmıyorken (port boş ya da node olmayan programda) beklemeden 0 döner',
  { skip: !windows, timeout: 60000 }, async (t) => {
    const { kok, dizin, surecler } = ozelKurulum(t);
    const bos = await durdur(dizin, await bosPort());
    assert.equal(bos.kod, 0);
    assert.ok(bos.ms < 4000, `boş portta ${bos.ms} ms`);
    const baskaExe = path.join(kok, 'baska.exe');
    fs.copyFileSync(process.execPath, baskaExe);
    const port = await bosPort();
    const hazir = path.join(kok, 'hazir.txt');
    const yabanci = spawn(baskaExe, ['-e',
      "require('node:net').createServer().listen(Number(process.env.PORT), '127.0.0.1', () => require('node:fs').writeFileSync(process.env.HAZIR, '1'))"], {
      env: { ...process.env, PORT: String(port), HAZIR: hazir }, stdio: 'ignore', windowsHide: true,
    });
    surecler.push(yabanci);
    await dosyaBekle(hazir);
    const dolu = await durdur(dizin, port);
    assert.equal(dolu.kod, 0);
    assert.ok(dolu.ms < 4000, `başka programın portunda ${dolu.ms} ms`);
    assert.equal(yasiyor(yabanci.pid), true);
  });

test('durdurma: sistem node ile açılmış takılı sunucu kapatılır (yolda boşluk, Türkçe harf, & ve kesme işareti)',
  { skip: !windows, timeout: 60000 }, async (t) => {
    const { dizin, surecler, pidler } = ozelKurulum(t);
    const port = await bosPort();
    const baslatici = batCalistir(path.join(dizin, 'kurulum', 'eczam-sunucu.bat'), port);
    surecler.push(baslatici);
    const pid = Number(await dosyaBekle(path.join(dizin, 'web', 'data', 'pid.txt')));
    pidler.push(pid);
    const { kod } = await durdur(dizin, port);
    assert.equal(kod, 0);
    assert.equal(yasiyor(pid), false, 'takılı sunucu kapatılmalı');
    await Promise.race([baslatici.exitCode === null ? cikisBekle(baslatici) : null, bekle(8000)]);
    assert.equal(baslatici.exitCode, 0, 'başlatıcı yeniden açmadan çıkmalı');
  });

test('durdurma: kurulumla gelen node.exe ile açılmış takılı sunucu, başlatıcı betik olmadan da kapatılır',
  { skip: !windows, timeout: 60000 }, async (t) => {
    const { dizin, surecler } = ozelKurulum(t);
    fs.mkdirSync(path.join(dizin, 'node'));
    const node = path.join(dizin, 'node', 'node.exe');
    fs.copyFileSync(process.execPath, node);
    const port = await bosPort();
    const sunucu = spawn(node, ['server\\index.js'], {
      cwd: path.join(dizin, 'web'), env: { ...process.env, PORT: String(port) }, stdio: 'ignore', windowsHide: true,
    });
    surecler.push(sunucu);
    await dosyaBekle(path.join(dizin, 'web', 'data', 'pid.txt'));
    const { kod } = await durdur(dizin, port);
    assert.equal(kod, 0);
    await Promise.race([sunucu.exitCode === null ? cikisBekle(sunucu) : null, bekle(5000)]);
    assert.equal(yasiyor(sunucu.pid), false);
  });
