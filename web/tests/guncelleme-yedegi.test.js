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
