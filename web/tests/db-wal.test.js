const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const MiB = 1024 * 1024;
const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-p11-wal-'));
const dbYolu = path.join(dizin, 'test.db');
process.env.ECZANEM_DB_PATH = dbYolu;
process.env.ECZAM_VT_BAKIMI = '0';
const vt = require('../server/db');
const { baseDb: db } = vt;
test.after(() => {
  try {
    db.close();
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});

const veri = (n) => 'x'.repeat(n);
function yaz(baglanti, tablo, adet, boyut = 4000) {
  const ekle = baglanti.prepare(`INSERT INTO ${tablo} (veri) VALUES (?)`);
  for (let i = 0; i < adet; i += 100) {
    baglanti.exec('BEGIN');
    for (let j = i; j < Math.min(adet, i + 100); j++) ekle.run(veri(boyut));
    baglanti.exec('COMMIT');
  }
}

test('dosya tabanlı veritabanı WAL ve NORMAL ile açılır, anlık kopya son işlemi içerir', () => {
  assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
  assert.equal(db.prepare('PRAGMA synchronous').get().synchronous, 1);
  assert.equal(db.prepare('PRAGMA journal_size_limit').get().journal_size_limit, 16 * MiB);
  const { yedekVerisi, geriYukle } = require('../server/yedek');
  db.exec("INSERT INTO subeler (ad) VALUES ('WAL deneme')");
  const yedek = yedekVerisi();
  db.exec("DELETE FROM subeler WHERE ad = 'WAL deneme'");
  geriYukle(yedek.tablolar, yedek.ayarlar);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM subeler WHERE ad = 'WAL deneme'").get().n, 1);
  db.exec('CREATE TABLE wal_deneme (n INTEGER); INSERT INTO wal_deneme VALUES (17)');
  const dosya = path.join(dizin, 'kopya.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const kopya = new DatabaseSync(dosya);
  try {
    assert.equal(kopya.prepare('SELECT n FROM wal_deneme').get().n, 17);
    assert.equal(kopya.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
  } finally {
    kopya.close();
  }
});

test('uzun okuyucu WAL dosyasını pinler; bakım beklemeden döner, okuyucu bitince WAL 16 MiB altına iner', () => {
  db.exec('CREATE TABLE uzun_okuma (id INTEGER PRIMARY KEY, veri TEXT)');
  const okuyucu = new DatabaseSync(dbYolu, { readOnly: true });
  try {
    okuyucu.exec('BEGIN');
    assert.equal(okuyucu.prepare('SELECT COUNT(*) AS n FROM uzun_okuma').get().n, 0);
    yaz(db, 'uzun_okuma', 6000); // ~24 MiB
    const pinli = vt.walBayti();
    assert.ok(pinli > vt.WAL_TIPIK_BAYT, `okuyucu varken WAL büyümeli: ${pinli}`);
    assert.ok(pinli <= vt.WAL_YOGUN_BAYT, `yoğun WAL bütçesi aşıldı: ${pinli}`);
    const t0 = performance.now();
    const bakim = vt.walBakimi();
    assert.ok(performance.now() - t0 < 2000, 'bakım okuyucuyu beklememeli');
    assert.equal(bakim.islem, 'okuyucu_bekliyor');
    assert.equal(okuyucu.prepare('SELECT COUNT(*) AS n FROM uzun_okuma').get().n, 0, 'okuyucunun anlık görüntüsü korunur');
  } finally {
    okuyucu.exec('COMMIT');
    okuyucu.close();
  }
  // Okuyucu bitti: yeni yazılar WAL'ı baştan kullanır ve journal_size_limit dosyayı kısaltır.
  yaz(db, 'uzun_okuma', 1200);
  assert.ok(vt.walBayti() <= vt.WAL_TIPIK_BAYT, `okuyucu sonrası WAL tipik bütçede olmalı: ${vt.walBayti()}`);
  db.exec('DELETE FROM uzun_okuma WHERE id > 6000');
  const bakim = vt.walBakimi();
  assert.ok(['yok', 'kisaltildi'].includes(bakim.islem), bakim.islem);
  assert.ok(vt.walBayti() <= vt.WAL_TIPIK_BAYT);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM uzun_okuma').get().n, 6000);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
});

test('WAL bakımı tipik bütçenin üstündeki dosyayı beklemeden kısaltır', () => {
  const dosya = path.join(dizin, 'kisalt.db');
  const b = new DatabaseSync(dosya);
  try {
    // Kendiliğinden denetim noktası kapalı: WAL dosyası bakım olmadan küçülmez.
    b.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (id INTEGER PRIMARY KEY, veri TEXT)');
    yaz(b, 't', 5000);
    assert.ok(vt.walBayti(dosya) > vt.WAL_TIPIK_BAYT);
    const sonuc = vt.walBakimi(b, dosya);
    assert.equal(sonuc.islem, 'kisaltildi');
    assert.ok(sonuc.wal_bayt <= vt.WAL_TIPIK_BAYT);
    assert.equal(b.prepare('SELECT COUNT(*) AS n FROM t').get().n, 5000);
    assert.equal(b.prepare('PRAGMA busy_timeout').get().timeout, 5000, 'bekleme süresi geri yüklenir');
  } finally {
    b.close();
  }
});

test('boş alan bakımı: eşik altında ve gündüz VACUUM yok, gece eşik üstünde VACUUM; yedek ve geri yükleme bozulmaz', async () => {
  db.exec('CREATE TABLE bos_alan (id INTEGER PRIMARY KEY, veri TEXT)');
  yaz(db, 'bos_alan', 4000);
  db.exec('DELETE FROM bos_alan WHERE id % 10 = 0');
  let r = await vt.bosAlanBakimi({ saat: 3 });
  assert.equal(r.yapildi, false);
  assert.equal(r.sebep, 'esik_alti');

  db.exec('DELETE FROM bos_alan WHERE id % 10 <> 1');
  const once = vt.vtDurumu();
  assert.ok(vt.bosAlanBakimiGerekli(once), JSON.stringify(once));
  r = await vt.bosAlanBakimi({ saat: 14 });
  assert.equal(r.sebep, 'pencere_disi');
  assert.equal(vt.vtDurumu().sayfa, once.sayfa);

  r = await vt.bosAlanBakimi({ saat: 3 });
  assert.equal(r.yapildi, true, JSON.stringify(r));
  const sonra = vt.vtDurumu();
  assert.equal(sonra.bos_sayfa, 0);
  assert.ok(sonra.sayfa <= once.sayfa - once.bos_sayfa, `${sonra.sayfa} / ${once.sayfa}`);
  assert.ok(sonra.wal_bayt <= vt.WAL_TIPIK_BAYT);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bos_alan').get().n, 400);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');

  const { yedekVerisi, geriYukle } = require('../server/yedek');
  db.exec("INSERT INTO subeler (ad) VALUES ('Bakim sonrasi')");
  const yedek = yedekVerisi();
  db.exec("DELETE FROM subeler WHERE ad = 'Bakim sonrasi'");
  geriYukle(yedek.tablolar, yedek.ayarlar);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM subeler WHERE ad = 'Bakim sonrasi'").get().n, 1);
});

test('optimize yalnız istatistik yazar, satış tarihi sorgusu dizini kullanmaya devam eder', () => {
  const sube = db.prepare("INSERT INTO subeler (ad) VALUES ('Plan subesi')").run().lastInsertRowid;
  const kullanici = db.prepare("SELECT id FROM kullanicilar ORDER BY id LIMIT 1").get()?.id ?? null;
  const ekle = db.prepare("INSERT INTO satislar (sube_id, kullanici_id, toplam_tutar, tarih) VALUES (?, ?, 1, datetime('now', ?))");
  db.exec('BEGIN');
  for (let i = 0; i < 3000; i++) ekle.run(sube, kullanici, `-${i % 400} hours`);
  db.exec('COMMIT');
  const sql = 'SELECT COUNT(*) AS n FROM satislar WHERE sube_id = ? AND tarih >= ? AND tarih < ?';
  const plan = () => db.prepare('EXPLAIN QUERY PLAN ' + sql).all(sube, '2000-01-01', '2100-01-01').map((r) => r.detail).join(' | ');
  const oncekiPlan = plan();
  db.prepare(sql).get(sube, '2000-01-01', '2100-01-01');
  assert.equal(vt.vtOptimize(), true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_schema WHERE name = 'sqlite_stat1'").get().n, 1);
  assert.equal(db.prepare('PRAGMA analysis_limit').get().analysis_limit, 400);
  assert.match(plan(), /idx_satislar_sube_tarih/);
  assert.equal(plan(), oncekiPlan);
  db.exec('BEGIN');
  try {
    assert.equal(vt.vtOptimize(), false, 'işlem içindeyken optimize atlanır');
  } finally {
    db.exec('ROLLBACK');
  }
});

// Çocuk süreç db.js ile açar, onaylanmış her işlemden sonra bildirir; ana süreç onu zorla öldürür.
function cocukYazici(dosya, mod) {
  const kod = `
    process.env.ECZANEM_DB_PATH = ${JSON.stringify(dosya)};
    process.env.ECZAM_VT_BAKIMI = '0';
    const vt = require(${JSON.stringify(path.join(__dirname, '..', 'server', 'db.js'))});
    const db = vt.baseDb;
    db.exec('CREATE TABLE IF NOT EXISTS cokme (id INTEGER PRIMARY KEY, parti INTEGER, veri TEXT)');
    const ekle = db.prepare('INSERT INTO cokme (parti, veri) VALUES (?, ?)');
    let parti = 0;
    if (${JSON.stringify(mod)} === 'vacuum') {
      db.exec('BEGIN'); for (let i = 0; i < 3000; i++) ekle.run(0, 'v'.repeat(3000)); db.exec('COMMIT');
      db.exec('DELETE FROM cokme WHERE id % 3 <> 0');
      process.send({ onay: 1000 }, () => process.send({ vacuum: true }, () => { for (;;) db.exec('VACUUM'); }));
    } else {
      const dongu = () => {
        for (let k = 0; k < 5; k++) {
          parti++;
          db.exec('BEGIN'); for (let i = 0; i < 50; i++) ekle.run(parti, 'c'.repeat(2000)); db.exec('COMMIT');
          if (parti % 10 === 0) vt.walBakimi();
        }
        process.send({ onay: parti * 50 }, () => setImmediate(dongu));
      };
      dongu();
    }`;
  return spawn(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', kod], { cwd: dizin, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
}

async function oldurVeDenetle(t, mod, kosul) {
  const dosya = path.join(dizin, `cokme-${mod}.db`);
  const cocuk = cocukYazici(dosya, mod);
  let hata = '';
  cocuk.stderr.on('data', (p) => { hata += p; });
  let onay = 0;
  const kapandi = new Promise((r) => cocuk.once('close', r));
  let olduruldu = false;
  try {
    await new Promise((tamam, ret) => {
      const zaman = setTimeout(() => ret(new Error('çocuk yanıt vermedi: ' + hata)), 60000);
      cocuk.on('message', (m) => {
        if (m.onay) onay = m.onay;
        if (!olduruldu && kosul(m, onay)) {
          olduruldu = true;
          clearTimeout(zaman);
          setTimeout(() => { cocuk.kill('SIGKILL'); tamam(); }, mod === 'vacuum' ? 150 : 0);
        }
      });
      cocuk.once('exit', () => { if (!olduruldu) { clearTimeout(zaman); ret(new Error('çocuk erken kapandı: ' + hata)); } });
    });
  } finally {
    if (cocuk.exitCode === null && cocuk.signalCode === null) cocuk.kill('SIGKILL');
    await kapandi;
  }
  const b = new DatabaseSync(dosya);
  try {
    assert.equal(b.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    const n = b.prepare('SELECT COUNT(*) AS n FROM cokme').get().n;
    if (mod === 'vacuum') assert.equal(n, onay);
    else assert.ok(n >= onay && n % 50 === 0, `onaylanan ${onay}, bulunan ${n}`);
    t.diagnostic(`${mod}: onaylanan ${onay}, kurtarılan ${n}`);
  } finally {
    b.close();
  }
}

test('yazma sırasında süreç çökerse onaylanan işlemler kaybolmaz, veritabanı bütün kalır', async (t) => {
  await oldurVeDenetle(t, 'yazma', (_m, onay) => onay >= 2500);
});

test('VACUUM sırasında süreç çökerse veritabanı bütün kalır', async (t) => {
  await oldurVeDenetle(t, 'vacuum', (m) => m.vacuum === true);
});
