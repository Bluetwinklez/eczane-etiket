// Yazan islemler BEGIN IMMEDIATE ile baslar. Ertelenmis BEGIN'de once okunup sonra yazilirken baska bir baglanti
// (veri tasima isci ipligi, yedekleme) araya yazarsa SQLite WAL'da busy_timeout'a bakilmadan "database is locked" verir.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

function dosyalar(klasor) {
  return fs.readdirSync(klasor, { withFileTypes: true }).flatMap((g) => {
    const yol = path.join(klasor, g.name);
    return g.isDirectory() ? dosyalar(yol) : g.name.endsWith('.js') ? [yol] : [];
  });
}

test('sunucu kodunda ertelenmis BEGIN yok', () => {
  const kok = path.join(__dirname, '..', 'server');
  const bulunan = [];
  for (const dosya of dosyalar(kok)) {
    fs.readFileSync(dosya, 'utf8').split('\n').forEach((satir, i) => {
      if (/exec\(\s*['"`]\s*BEGIN(\s+DEFERRED)?\s*;?\s*['"`]\s*\)/i.test(satir)) bulunan.push(`${path.relative(kok, dosya)}:${i + 1}`);
    });
  }
  assert.deepEqual(bulunan, []);
});

test('ana baglanti kilit bekler (busy_timeout)', () => {
  const { baseDb } = require('../server/db');
  assert.ok(Object.values(baseDb.prepare('PRAGMA busy_timeout').get())[0] >= 5000);
});
