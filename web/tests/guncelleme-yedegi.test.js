const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const kok = path.join(__dirname, '..', '..');
const betik = path.join(kok, 'web', 'server', 'guncelleme-yedegi.js');

function calistir(...args) {
  return spawnSync(process.execPath, [betik, ...args], { encoding: 'utf8' });
}

function deneme(t) {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), "eczam yedek 'ş' "));
  const kaynak = path.join(dizin, 'eczane.db');
  const db = new DatabaseSync(kaynak);
  t.after(() => {
    db.close();
    fs.rmSync(dizin, { recursive: true, force: true });
  });
  db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE subeler (id INTEGER PRIMARY KEY)');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO subeler VALUES (17)');
  return { dizin, kaynak };
}

test('güncelleme yedeği ana dosyaya yazılmamış WAL kaydını içerir ve önceki yedeği korur', (t) => {
  const { dizin, kaynak } = deneme(t);
  const duz = path.join(dizin, 'yalniz-ana-dosya.db');
  fs.copyFileSync(kaynak, duz);
  const eksik = new DatabaseSync(duz, { readOnly: true });
  try {
    assert.equal(eksik.prepare('SELECT count(*) AS n FROM subeler').get().n, 0);
  } finally {
    eksik.close();
  }

  const hedef = path.join(dizin, 'yedekler');
  for (let i = 0; i < 2; i++) {
    const sonuc = calistir('yedek', kaynak, hedef);
    assert.equal(sonuc.status, 0, sonuc.stderr);
  }
  const dosyalar = fs.readdirSync(hedef);
  assert.equal(dosyalar.length, 2);
  for (const ad of dosyalar) {
    assert.match(ad, /^guncelleme-oncesi-\d{8}-\d{6}-.*\.db$/);
    const yedek = new DatabaseSync(path.join(hedef, ad), { readOnly: true });
    try {
      assert.equal(yedek.prepare('SELECT id FROM subeler').get().id, 17);
      assert.equal(yedek.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
    } finally {
      yedek.close();
    }
  }
});

test('bozuk hedef ve bozuk kaynak Türkçe hata ile güncellemeyi durdurur', (t) => {
  const { dizin, kaynak } = deneme(t);
  const dosya = path.join(dizin, 'bozuk.db');
  fs.writeFileSync(dosya, 'bozuk SQLite');
  for (const [girdi, hedef] of [[kaynak, dosya], [dosya, path.join(dizin, 'yedekler')]]) {
    const sonuc = calistir('yedek', girdi, hedef);
    assert.equal(sonuc.status, 1);
    assert.match(sonuc.stderr, /yedek alınamadı/i);
  }
  assert.equal(fs.readFileSync(dosya, 'utf8'), 'bozuk SQLite');
});

test('sihirbazın kullandığı taşıma kopyası son WAL kaydını tek dosyada tutar ve hedefi ezmez', (t) => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-tasima-'));
  t.after(() => fs.rmSync(dizin, { recursive: true, force: true }));
  const kaynak = path.join(dizin, 'eczane.db');
  const hazirla = spawnSync(process.execPath, ['-e', `
    const db = new (require('node:sqlite').DatabaseSync)(process.argv[1]);
    db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE subeler (id INTEGER PRIMARY KEY)');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO subeler VALUES (17)');
    process.exit(0);
  `, kaynak], { encoding: 'utf8' });
  assert.equal(hazirla.status, 0, hazirla.stderr);
  assert.ok(fs.statSync(kaynak + '-wal').size > 0);
  const hedef = path.join(dizin, 'taşınan.db');
  let sonuc = calistir('tasi', kaynak, hedef);
  assert.equal(sonuc.status, 0, sonuc.stderr);
  sonuc = calistir('tasi', kaynak, hedef);
  assert.equal(sonuc.status, 1);
  const tasinan = new DatabaseSync(hedef, { readOnly: true });
  try {
    assert.equal(tasinan.prepare('SELECT id FROM subeler').get().id, 17);
    assert.equal(tasinan.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(fs.existsSync(hedef + '-wal'), false);
  } finally {
    tasinan.close();
  }
});

test('sihirbaz denemesi sağlam ama eksik satırlı kopyayı reddeder', (t) => {
  const { dizin, kaynak } = deneme(t);
  const eksik = path.join(dizin, 'eksik.db');
  fs.copyFileSync(kaynak, eksik);
  const sonuc = calistir('denetle', kaynak, eksik);
  assert.equal(sonuc.status, 1);
  assert.match(sonuc.stderr, /satır sayıları kaynakla eşleşmedi/);
  assert.equal(calistir('denetle', kaynak, kaynak).status, 0);
});

test('Windows güncelleyicisi yedek hatasında Git çalıştırmadan eski kurulumu açar', { skip: process.platform !== 'win32' }, (t) => {
  const { dizin, kaynak } = deneme(t);
  const kurulum = path.join(dizin, 'kurulum');
  const server = path.join(dizin, 'web', 'server');
  const veri = path.join(dizin, 'web', 'data');
  for (const klasor of [kurulum, server, veri, path.join(dizin, '.git')]) fs.mkdirSync(klasor, { recursive: true });
  fs.copyFileSync(kaynak, path.join(veri, 'eczane.db'));
  fs.copyFileSync(betik, path.join(server, 'guncelleme-yedegi.js'));
  fs.copyFileSync(path.join(kok, 'kurulum', 'eczam-guncelle.bat'), path.join(kurulum, 'eczam-guncelle.bat'));
  fs.writeFileSync(path.join(veri, 'yedekler'), 'Hedefin klasör olmasını engelle.');
  fs.writeFileSync(path.join(kurulum, 'eczam-durdur.bat'), '@exit /b 0\r\n');
  fs.writeFileSync(path.join(kurulum, 'eczam-baslat.bat'), '@echo acildi>yeniden-acildi.txt\r\n');
  fs.writeFileSync(path.join(kurulum, 'git.cmd'), '@echo git>git-calisti.txt\r\n');
  const sonuc = spawnSync('cmd.exe', ['/d', '/c', 'eczam-guncelle.bat'], {
    cwd: kurulum, env: { ...process.env, PATH: kurulum + path.delimiter + process.env.PATH },
    encoding: 'utf8', input: '\r\n', timeout: 10000,
  });
  assert.equal(sonuc.status, 1, sonuc.error?.message || sonuc.stdout);
  assert.match(sonuc.stdout, /Güncelleme durduruldu/);
  assert.equal(fs.existsSync(path.join(dizin, 'git-calisti.txt')), false);
  assert.equal(fs.existsSync(path.join(dizin, 'yeniden-acildi.txt')), true);
});

test('PowerShell kurulumu yedek hata verirse Git pull çağırmaz, başarıda yedekten sonra çağırır', { skip: process.platform !== 'win32' }, (t) => {
  const { dizin, kaynak } = deneme(t);
  const server = path.join(dizin, 'web', 'server');
  const veri = path.join(dizin, 'web', 'data');
  for (const klasor of [server, veri, path.join(dizin, '.git')]) fs.mkdirSync(klasor, { recursive: true });
  fs.copyFileSync(kaynak, path.join(veri, 'eczane.db'));
  fs.copyFileSync(betik, path.join(server, 'guncelleme-yedegi.js'));
  const hedef = path.join(veri, 'yedekler');
  fs.writeFileSync(hedef, 'Hedefin klasör olmasını engelle.');
  const kurulum = path.join(kok, 'kurulum', 'eczam-kur.ps1');
  const sarmalayici = path.join(dizin, 'deneme.ps1');
  fs.writeFileSync(sarmalayici, `
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    function Read-Host {}
    function git {
      $hedef = Join-Path $env:ECZAM_KLASOR 'web/data/yedekler'
      $yedek = if (Test-Path -LiteralPath $hedef -PathType Container) { Get-ChildItem -LiteralPath $hedef -Filter '*.db' }
      if (-not $yedek) { Write-Host 'PULL_YEDEKSIZ' } else { Write-Host 'PULL_YEDEKLI' }
      $global:LASTEXITCODE = 7
    }
    & $env:ECZAM_TEST_KURULUM
    exit $LASTEXITCODE
  `);
  const kur = () => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', sarmalayici], {
    encoding: 'utf8', timeout: 15000, env: { ...process.env, ECZANEM_DB_PATH: '', ECZAM_KLASOR: dizin, ECZAM_TEST_KURULUM: kurulum }
  });
  const hata = kur();
  t.diagnostic(`Yedek hatasında Git çağrısı: ${(hata.stdout.match(/PULL_/g) || []).length}`);
  assert.equal(hata.status, 1, hata.error?.message || hata.stderr);
  assert.doesNotMatch(hata.stdout, /PULL_/);
  assert.match(hata.stdout, /Güncelleme durduruldu.*yedeği alınamadı/);
  fs.unlinkSync(hedef);
  const basari = kur();
  t.diagnostic(`Başarılı yedekte Git çağrısı: ${(basari.stdout.match(/PULL_/g) || []).length}`);
  assert.match(basari.stdout, /PULL_YEDEKLI/, basari.stderr);
  assert.doesNotMatch(basari.stdout, /PULL_YEDEKSIZ/);
  assert.equal(fs.readdirSync(hedef).length, 1);

  const ozelDb = 'özel veri.db';
  fs.renameSync(path.join(veri, 'eczane.db'), path.join(veri, ozelDb));
  fs.unlinkSync(path.join(hedef, fs.readdirSync(hedef)[0]));
  fs.copyFileSync(path.join(kok, 'web', 'server', 'ortamDosyasi.js'), path.join(server, 'ortamDosyasi.js'));
  fs.writeFileSync(path.join(dizin, 'web', '.env'), `ECZANEM_DB_PATH="data/${ozelDb}"\n`);
  const ozel = kur();
  assert.match(ozel.stdout, /PULL_YEDEKLI/, ozel.stderr);
  assert.equal(fs.readdirSync(hedef).length, 1);
});
