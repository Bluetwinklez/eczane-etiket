const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

test('dosya tabanlı veritabanı WAL ve NORMAL ile açılır, anlık kopya son işlemi içerir', (t) => {
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-wal-'));
  t.after(() => fs.rmSync(dizin, { recursive: true, force: true }));
  process.env.ECZANEM_DB_PATH = path.join(dizin, 'test.db');
  const { baseDb: db } = require('../server/db');
  try {
    assert.equal(db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    assert.equal(db.prepare('PRAGMA synchronous').get().synchronous, 1);
    const { yedekVerisi, geriYukle } = require('../server/yedek');
    db.exec("INSERT INTO subeler (ad) VALUES ('WAL deneme')");
    const yedek = yedekVerisi();
    db.exec("DELETE FROM subeler WHERE ad = 'WAL deneme'");
    geriYukle(yedek.tablolar, yedek.ayarlar);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM subeler WHERE ad = 'WAL deneme'").get().n, 1);
    db.exec("CREATE TABLE wal_deneme (n INTEGER); INSERT INTO wal_deneme VALUES (17)");
    const dosya = path.join(dizin, 'kopya.db');
    db.prepare('VACUUM INTO ?').run(dosya);
    const kopya = new DatabaseSync(dosya);
    try {
      assert.equal(kopya.prepare('SELECT n FROM wal_deneme').get().n, 17);
      assert.equal(kopya.prepare('PRAGMA journal_mode').get().journal_mode, 'delete');
    } finally {
      kopya.close();
    }
  } finally {
    db.close();
  }
});
