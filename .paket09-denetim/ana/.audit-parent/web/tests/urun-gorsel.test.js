const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_GORSEL_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-gorsel-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');

// En kucuk gecerli JPEG ve PNG baslangiclari (icerik turu sihirli baytlardan anlasilir)
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1), Buffer.from([0xff, 0xd9])]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 2)]);

async function yukle(s, istemci, id, govde, tur = 'image/jpeg') {
  const r = await fetch(`${s.base}/api/ilaclar/${id}/gorsel`, { method: 'PUT', headers: { 'Content-Type': tur, Cookie: istemci.cerez() }, body: govde });
  return { status: r.status, data: await r.json().catch(() => null) };
}

test('urun fotografi: eczaci yukler, herkes gorur, kasiyer yukleyemez, kaldirilabilir', async () => {
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const id = (await eczaci.get('/api/ilaclar')).data[0].id;
    assert.equal((await fetch(`${s.base}/api/ilaclar/${id}/gorsel`)).status, 401, 'giris gerekli');
    assert.equal((await yukle(s, kasiyer, id, JPEG)).status, 403);
    assert.equal((await yukle(s, eczaci, id, Buffer.from('<svg onload=alert(1)>'), 'image/jpeg')).status, 415, 'tur icerikten anlasilir');
    const r = await yukle(s, eczaci, id, JPEG);
    assert.equal(r.status, 200);
    assert.ok(r.data.gorsel_surum > 0);
    const ilac = (await eczaci.get(`/api/ilaclar/${id}`)).data;
    assert.equal(ilac.gorsel_surum, r.data.gorsel_surum);
    const g = await fetch(`${s.base}/api/ilaclar/${id}/gorsel?v=${r.data.gorsel_surum}`, { headers: { Cookie: kasiyer.cerez() } });
    assert.equal(g.status, 200);
    assert.equal(g.headers.get('content-type'), 'image/jpeg');
    assert.match(g.headers.get('cache-control'), /private/);
    assert.deepEqual(Buffer.from(await g.arrayBuffer()), JPEG);
    // Turu degisince eski dosya silinir
    assert.equal((await yukle(s, eczaci, id, PNG, 'image/png')).status, 200);
    const dosyalar = fs.readdirSync(process.env.ECZAM_GORSEL_KLASORU).filter((d) => d.startsWith(`${id}.`));
    assert.deepEqual(dosyalar, [`${id}.png`]);
    // Mobil populer urunler gorsel_surum'u tasir
    const ozet = (await eczaci.get('/api/mobil/ozet?donem=ay')).data;
    assert.ok(ozet.populer.every((u) => 'gorsel_surum' in u));
    assert.equal((await eczaci.del(`/api/ilaclar/${id}/gorsel`)).status, 204);
    assert.equal((await eczaci.get(`/api/ilaclar/${id}`)).data.gorsel_surum, 0);
    assert.equal((await fetch(`${s.base}/api/ilaclar/${id}/gorsel`, { headers: { Cookie: kasiyer.cerez() } })).status, 404);
  } finally {
    await s.kapat();
  }
});

test('urun fotografi: 2 MB ustu reddedilir', async () => {
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const id = (await eczaci.get('/api/ilaclar')).data[0].id;
    const buyuk = Buffer.concat([JPEG.subarray(0, 4), Buffer.alloc(2 * 1024 * 1024 + 10)]);
    assert.equal((await yukle(s, eczaci, id, buyuk)).status, 413);
  } finally {
    await s.kapat();
  }
});
