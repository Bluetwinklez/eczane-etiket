const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const geciciKok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-paket-'));
process.env.ECZAM_FATURA_KLASORU = path.join(geciciKok, 'faturalar');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(geciciKok, 'olmayan-ai-anahtar');
delete process.env.ANTHROPIC_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_AUTH_TOKEN;

const { sunucuBaslat, girisliIstemci, bilgisizSayfaOcr, okumaBitince } = require('./helpers');
require('../server/app').locals.faturaSayfaOcr = bilgisizSayfaOcr();
const { db } = require('../server/db');

const sayfa = (dolgu) => 'data:image/jpeg;base64,' + Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, dolgu), Buffer.from([0xff, 0xd9])
]).toString('base64');
const adet = () => db.prepare('SELECT COUNT(*) AS c FROM faturalar').get().c;
const ORTAK = /bir sayfası #(\d+) numaralı faturada da kayıtlı/;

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

test('pakette iki kez gelen sayfa tek sayılır ve mükerrer yakalanır', async () => {
  const ilk = await eczaci.post('/api/faturalar', { sayfalar: [sayfa(1), sayfa(1)] });
  assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
  assert.equal((await okumaBitince(eczaci, ilk.data.id)).sayfa_sayisi, 1);
  const once = adet();
  for (const sayfalar of [[sayfa(1)], [sayfa(1), sayfa(1)]]) {
    const tekrar = await eczaci.post('/api/faturalar', { sayfalar });
    assert.equal(tekrar.status, 409, JSON.stringify(tekrar.data));
    assert.equal(tekrar.data.fatura_id, ilk.data.id);
  }
  assert.equal(adet(), once);
});

test('tekrarlanan sayfanın telefonda okunan metni de bir kez alınır', async () => {
  const metin = ['--- SAYFA 1 ---', 'BIRINCI', '--- SAYFA 2 ---', 'BIRINCI', '--- SAYFA 3 ---', 'IKINCI'].join('\n');
  const r = await eczaci.post('/api/faturalar', { sayfalar: [sayfa(5), sayfa(5), sayfa(6)], ocr_metin: metin });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = await okumaBitince(eczaci, r.data.id);
  assert.equal(f.sayfa_sayisi, 2);
  const kayitli = db.prepare('SELECT ocr_metin FROM faturalar WHERE id = ?').get(r.data.id).ocr_metin;
  assert.equal(kayitli.match(/BIRINCI/g).length, 1, kayitli);
  assert.match(kayitli, /SAYFA 2 ---\s+IKINCI/);
});

test('kayıtlı bir sayfayı içeren çok sayfalı paket iki sayfayla kaydedilir ve uyarılır', async () => {
  const tek = await eczaci.post('/api/faturalar', { sayfalar: [sayfa(2)] });
  assert.equal(tek.status, 201, JSON.stringify(tek.data));
  await okumaBitince(eczaci, tek.data.id);
  const paket = await eczaci.post('/api/faturalar', { sayfalar: [sayfa(2), sayfa(3)] });
  assert.equal(paket.status, 201, JSON.stringify(paket.data));
  const f = await okumaBitince(eczaci, paket.data.id);
  assert.equal(f.sayfa_sayisi, 2);
  assert.equal(Number(ORTAK.exec(f.uyarilar.join(' '))?.[1]), tek.data.id, JSON.stringify(f.uyarilar));

  // Gerçek iki sayfalı fatura uyarısız kaydedilir
  const gercek = await eczaci.post('/api/faturalar', { sayfalar: [sayfa(7), sayfa(8)] });
  assert.equal(gercek.status, 201, JSON.stringify(gercek.data));
  assert.doesNotMatch((await okumaBitince(eczaci, gercek.data.id)).uyarilar.join(' '), ORTAK);
});
