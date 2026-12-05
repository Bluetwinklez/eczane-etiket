// Ucuncu tur sertlestirme: fiyat ust siniri, mal kabul tip denetimi, stil kurali, disk sifreleme kodu.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { kodCoz, diskSifreliMi } = require('../server/diskSifreleme');

let sunucu;
let eczaci;

before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
});
after(() => sunucu.kapat());

test('urun fiyati: asiri buyuk, negatif ya da sayi olmayan deger reddedilir', async () => {
  const govde = { ad: 'Fiyat Deneme', satis_fiyati: 10, alis_fiyati: 5 };
  for (const kotu of [1e9, -1, 'abc', [5], { a: 1 }]) {
    assert.equal((await eczaci.post('/api/ilaclar', { ...govde, satis_fiyati: kotu })).status, 400, `satis ${JSON.stringify(kotu)}`);
    assert.equal((await eczaci.post('/api/ilaclar', { ...govde, alis_fiyati: kotu })).status, 400, `alis ${JSON.stringify(kotu)}`);
  }
  const r = await eczaci.post('/api/ilaclar', govde);
  assert.equal(r.status, 201);
  assert.equal((await eczaci.put(`/api/ilaclar/${r.data.id}`, { ...govde, satis_fiyati: 1e9 })).status, 400);
  assert.equal((await eczaci.put(`/api/ilaclar/${r.data.id}`, { ...govde, satis_fiyati: 12.5 })).status, 200);
  assert.equal(db.prepare('SELECT satis_fiyati FROM ilaclar WHERE id = ?').get(r.data.id).satis_fiyati, 12.5);
});

test('mal kabul: dizi ya da nesne tipli alanlar 500 yerine 400 doner', async () => {
  const kalem = { ilac_id: 1, adet: 1, alis_fiyati: 5 };
  const dene = async (govde) => (await eczaci.post('/api/mal-kabul', govde)).status;
  assert.equal(await dene({ fatura_tarihi: ['2026-01-01'], kalemler: [kalem] }), 400);
  assert.equal(await dene({ fatura_no: { a: 1 }, kalemler: [kalem] }), 400);
  assert.equal(await dene({ kalemler: [{ ...kalem, skt: ['2027-01-01'] }] }), 400);
  assert.equal(await dene({ kalemler: [{ ...kalem, parti_no: { a: 1 } }] }), 400);
  assert.equal(await dene({ kalemler: [{ ...kalem, alis_fiyati: 1e9 }] }), 400);
});

test('stil kurali: sonradan eklenen <style> engellenir, sayfalarda gomulu stil kalmadi', async () => {
  const r = await fetch(sunucu.base + '/login.html');
  assert.match(r.headers.get('content-security-policy'), /style-src-elem 'self'/);
  const kok = path.join(__dirname, '..', 'public');
  const dosyalar = fs.readdirSync(kok, { recursive: true }).filter((d) => /\.(html|js)$/.test(d) && !/ocr[\\/]/.test(d));
  for (const d of dosyalar) {
    const metin = fs.readFileSync(path.join(kok, d), 'utf8');
    assert.ok(!/<style[\s>]|createElement\(['"]style['"]\)/.test(metin), `${d} icinde gomulu stil var`);
  }
  for (const css of ['musteri-ekrani.css', 'yazdir-termal.css', 'yazdir-a4.css', 'rehber-yazdir.css']) {
    assert.equal((await fetch(`${sunucu.base}/css/${css}`)).status, 200, css);
  }
});

test('disk sifreleme kodu dogru yorumlanir; test ortaminda sorgu yapilmaz', () => {
  assert.equal(kodCoz('1\r\n'), true);
  assert.equal(kodCoz('6'), true);
  assert.equal(kodCoz('2'), false);
  assert.equal(kodCoz('5'), false);
  assert.equal(kodCoz(''), null);
  assert.equal(kodCoz('0'), null);
  assert.equal(diskSifreliMi(), null);
});
