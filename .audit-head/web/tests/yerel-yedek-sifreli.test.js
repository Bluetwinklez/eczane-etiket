const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sifreli-yedek-'));
process.env.ECZANEM_YEDEK_DIZINI = dizin;
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { yedegiDogrula } = require('../server/yedek');
const { yedegiAc } = require('../server/bulutYedek');

test('yerel yedek sifreli alinir ve yalnizca dogru sifreyle geri yuklenir', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    assert.equal((await admin.get('/api/sistem/yedek-saglik')).data.yerel_sifreli, false);
    process.env.ECZAM_YEDEK_SIFRESI = 'test-icin-sentetik-sifre';
    const yedek = (await admin.post('/api/yedekleme/otomatik/simdi', {})).data;
    assert.match(yedek.dosya, /\.eczam$/);
    assert.ok(yedegiDogrula(yedek.dosya) > 0);
    const auto = fs.readFileSync(path.join(dizin, yedek.dosya));
    assert.throws(() => yedegiAc(auto, ''), /şifreli/);
    const dis = await fetch(s.base + '/api/yedekleme/export', { headers: { Cookie: admin.cerez() } });
    assert.match(dis.headers.get('content-disposition'), /\.eczam/);
    const yedekVerisi = Buffer.from(await dis.arrayBuffer());
    assert.ok(JSON.parse(yedegiAc(yedekVerisi, process.env.ECZAM_YEDEK_SIFRESI)).tablolar.ilaclar.length);
    assert.equal((await admin.get('/api/sistem/yedek-saglik')).data.gecerli, true);
    const urun = await admin.post('/api/ilaclar', { ad: 'Yedekten sonra eklenen ürün', satis_fiyati: 11 });
    assert.equal(urun.status, 201);
    const yukle = (sifre) => fetch(s.base + '/api/yedekleme/import-dosya', { method: 'POST', body: yedekVerisi,
      headers: { Cookie: admin.cerez(), 'Content-Type': 'application/octet-stream', 'X-Yedek-Sifre': sifre } });
    assert.equal((await yukle('yanlis')).status, 400);
    assert.equal((await admin.get('/api/ilaclar/' + urun.data.id)).status, 200);
    const geri = await yukle(process.env.ECZAM_YEDEK_SIFRESI);
    assert.equal(geri.status, 200, await geri.clone().text());
    assert.equal((await admin.get('/api/ilaclar/' + urun.data.id)).status, 404);
    const liste = (await admin.get('/api/yedekleme/otomatik')).data;
    assert.ok(liste.length >= 2);
    assert.equal(liste.every((x) => x.dosya.endsWith('.eczam')), true);
  } finally {
    delete process.env.ECZAM_YEDEK_SIFRESI;
    await s.kapat();
    fs.rmSync(dizin, { recursive: true, force: true });
  }
});
