const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { mkdtempSync, rmSync } = fs;
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { sunucuBaslat, istemci, girisliIstemci } = require('./helpers');
const { db, dbContext, ayarYaz, hashPassword } = require('../server/db');
const app = require('../server/app');

test('ölçüm yedek ayarlarını, sürümü ve gerçek SQLite bağlantısının diskini ve kipini verir', async (t) => {
  const dizin = fs.realpathSync(mkdtempSync(join(tmpdir(), 'eczam-olcum-')));
  const dosya = join(dizin, 'deneme.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const kopya = new DatabaseSync(dosya);
  kopya.exec('PRAGMA journal_mode = WAL');
  const sifre = 'OlcumTesti2026!';
  const { hash, salt } = hashPassword(sifre);
  kopya.prepare("UPDATE kullanicilar SET sifre_hash = ?, sifre_salt = ?, sifre_degistirilmeli = 0 WHERE kullanici_adi = 'admin'")
    .run(hash, salt);
  dbContext.run(kopya, () => {
    ayarYaz('son_otomatik_yedek', '1796980800000');
    ayarYaz('son_yedek_hatasi', JSON.stringify({ zaman: '2026-12-11T10:00:00.000Z', mesaj: 'Diskte yer kalmadı' }));
  });
  const statfs = t.mock.method(fs.promises, 'statfs', async () => ({ bavail: 9, bsize: 4096 }));
  const { createServer } = require('node:http');
  const { once } = require('node:events');
  const server = createServer((req, res) => dbContext.run(kopya, () => app(req, res)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    kopya.close();
    rmSync(dizin, { recursive: true, force: true });
  });
  const admin = istemci('http://127.0.0.1:' + server.address().port);
  assert.equal((await admin.girisYap('admin', sifre)).status, 200);
  const { data, headers } = await admin.get('/api/sistem/olcum');
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.equal(data.sonBasariliYedekMs, 1796980800000);
  assert.deepEqual(data.sonYedekHatasi, { zamanMs: Date.parse('2026-12-11T10:00:00.000Z'), mesaj: 'Diskte yer kalmadı' });
  assert.equal(data.bosDiskBayt, 9 * 4096);
  assert.equal(statfs.mock.calls[0].arguments[0], dizin);
  assert.equal(data.veritabaniKipi, 'wal');
  assert.equal(data.surum, require('../package.json').version);

  statfs.mock.mockImplementation(async () => ({ bavail: 9, bsize: 4096, frsize: 1024 }));
  assert.equal((await admin.get('/api/sistem/olcum')).data.bosDiskBayt, 9 * 1024);
  statfs.mock.mockImplementation(async () => { throw new Error('desteklenmiyor'); });
  dbContext.run(kopya, () => ayarYaz('son_yedek_hatasi', 'eski bozuk ayar'));
  const bilinmeyen = await admin.get('/api/sistem/olcum');
  assert.equal(bilinmeyen.status, 200);
  assert.equal(bilinmeyen.data.bosDiskBayt, null);
  assert.equal(bilinmeyen.data.sonYedekHatasi, null);

  const bellek = await sunucuBaslat();
  t.after(bellek.kapat);
  const bellekAdmin = await girisliIstemci(bellek.base, 'admin');
  const { data: bellekOlcumu } = await bellekAdmin.get('/api/sistem/olcum');
  assert.equal(bellekOlcumu.bosDiskBayt, null);
  assert.equal(bellekOlcumu.veritabaniKipi, 'memory');
});
