const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const geciciKok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-tekrar-'));
const faturaKlasoru = path.join(geciciKok, 'faturalar');
process.env.ECZAM_FATURA_KLASORU = faturaKlasoru;
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(geciciKok, 'olmayan-ai-anahtar');
delete process.env.ANTHROPIC_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;

const { sunucuBaslat, girisliIstemci, bilgisizSayfaOcr, okumaBitince } = require('./helpers');
require('../server/app').locals.faturaSayfaOcr = bilgisizSayfaOcr();
const { db } = require('../server/db');

function sentetikJpeg(dolgu) {
  const veri = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
    Buffer.alloc(64, dolgu),
    Buffer.from([0xff, 0xd9])
  ]);
  return `data:image/jpeg;base64,${veri.toString('base64')}`;
}

const SAYFA_1 = sentetikJpeg(0x11);
const SAYFA_2 = sentetikJpeg(0x22);

let sunucu;
let eczaci;

before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
});

after(async () => {
  if (sunucu) await sunucu.kapat();
  fs.rmSync(geciciKok, { recursive: true, force: true });
});

test('ETTN olmayan fatura fotograf gonderimi ayni Idempotency-Key ile tekrarlandiginda ikinci kayit uretmez', async () => {
  const anahtar = 'mobil-fatura-foto-tekrar-001';
  const govde = { sayfalar: [SAYFA_1] };

  const ilk = await eczaci.post('/api/faturalar', govde, { 'Idempotency-Key': anahtar });
  assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
  assert.ok(Number.isInteger(ilk.data.id) && ilk.data.id > 0);
  assert.equal(ilk.data.durum, 'okunuyor');
  assert.equal((await okumaBitince(eczaci, ilk.data.id)).durum, 'bekliyor');
  assert.equal(ilk.headers.get('Idempotency-Replayed'), null);

  const tekrar = await eczaci.post('/api/faturalar', govde, { 'Idempotency-Key': anahtar });
  assert.equal(tekrar.status, 201, JSON.stringify(tekrar.data));
  assert.equal(tekrar.data.id, ilk.data.id);
  assert.deepEqual(tekrar.data, ilk.data);
  assert.equal(tekrar.headers.get('Idempotency-Replayed'), 'true');

  const kayitlar = db.prepare('SELECT id, ettn FROM faturalar ORDER BY id').all();
  assert.equal(kayitlar.length, 1);
  assert.equal(kayitlar[0].id, ilk.data.id);
  assert.equal(kayitlar[0].ettn, null);

  const klasorler = fs.readdirSync(faturaKlasoru);
  assert.deepEqual(klasorler, [String(ilk.data.id)]);

  const farkliSayfa = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA_2] }, { 'Idempotency-Key': anahtar });
  assert.equal(farkliSayfa.status, 409, JSON.stringify(farkliSayfa.data));
  assert.equal(db.prepare('SELECT COUNT(*) AS adet FROM faturalar').get().adet, 1);
  assert.deepEqual(fs.readdirSync(faturaKlasoru), [String(ilk.data.id)]);

  const farkliIcerik = await eczaci.post(
    '/api/faturalar',
    { sayfalar: [SAYFA_1], ocr_metin: 'Sentetik farkli fatura icerigi' },
    { 'Idempotency-Key': anahtar }
  );
  assert.equal(farkliIcerik.status, 409, JSON.stringify(farkliIcerik.data));
  assert.equal(db.prepare('SELECT COUNT(*) AS adet FROM faturalar').get().adet, 1);
  assert.deepEqual(fs.readdirSync(faturaKlasoru), [String(ilk.data.id)]);
});
