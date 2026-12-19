const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Bellekteki veritabanı (testler): işçi bu veriyi göremez, eski yol aynen çalışır.
const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-y02-bellek-'));
process.env.ECZANEM_DB_PATH = ':memory:';
process.env.ECZANEM_YEDEK_DIZINI = path.join(dizin, 'yedekler');
const { baseDb } = require('../server/db');
const { yedekVerisi, gunlukYedekAl } = require('../server/yedek');
const agirIs = require('../server/agirIs');

test.after(() => {
  baseDb.close();
  fs.rmSync(dizin, { recursive: true, force: true });
});

test('bellek veritabanında günlük yedek işçiye gitmez ve eski JSON ile aynıdır', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-10T10:00:00Z') });
  baseDb.prepare("INSERT INTO ilaclar (ad) VALUES ('Deneme Urun 1')").run();
  const eski = Buffer.from(JSON.stringify(yedekVerisi()));
  const once = agirIs.durum().isciIsi;
  const sonuc = await gunlukYedekAl();
  assert.equal(sonuc.alindi, true);
  assert.equal(agirIs.durum().isciIsi, once);
  assert.deepEqual(fs.readFileSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, sonuc.dosya)), eski);
});
