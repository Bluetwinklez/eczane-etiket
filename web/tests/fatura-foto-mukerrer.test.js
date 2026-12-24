const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { sunucuBaslat, girisliIstemci, bilgisizSayfaOcr, okumaBitince } = require('./helpers');
require('../server/app').locals.faturaSayfaOcr = bilgisizSayfaOcr();
const { db } = require('../server/db');

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 7), Buffer.from([0xff, 0xd9])]);
const SAYFA = `data:image/jpeg;base64,${JPEG.toString('base64')}`;
// İkinci sayfa ayrı bir fotoğraftır; aynı fotoğraf iki kez gelirse tek sayfa sayılır
const SAYFA2 = `data:image/jpeg;base64,${Buffer.concat([JPEG.subarray(0, 4), Buffer.alloc(300, 9), JPEG.subarray(-2)]).toString('base64')}`;
const SENTETIK_VKN = '1234567890';
const ALICI_VKN = '9876543210';

function yapayZekayiKapat(gorselKlasoru) {
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_API_KEY;
  process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(gorselKlasoru, 'olmayan-test-anahtari');
}

function ocrMetniOlustur(ettnMetni, faturaNo = 'TST2026000000201') {
  return [
    '--- SAYFA 1 ---',
    'ORNEK ECZA DEPOSU TIC. A.S.',
    `VKN: ${SENTETIK_VKN}  Ticaret Sicil: 99881`,
    `Alıcı VKN: ${ALICI_VKN}  Sayın Örnek Eczanesi`,
    `Fatura No: ${faturaNo}`,
    'Fatura Tarihi: 05.12.2026',
    'Vade Tarihi: 05.01.2027',
    `ETTN: ${ettnMetni}`,
    'Sıra  Ürün Adı               Barkod          Miktar Birim  Birim Fiyat  İsk%  KDV%   KDV Tutarı   Tutar',
    '1 PAROL 500 MG 20 TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00',
    'Mal Hizmet Toplam Tutarı: 500,00 TL',
    'Hesaplanan KDV: 50,00 TL',
    'Ödenecek Tutar: 550,00 TL'
  ].join('\n');
}

test('foto fatura kabulunde ayni ETTN QR ile ikinci kez kaydedilmez', async () => {
  const gorselKlasoru = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-mukerrer-qr-'));
  yapayZekayiKapat(gorselKlasoru);
  process.env.ECZAM_FATURA_KLASORU = gorselKlasoru;

  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const oncekiToplam = db.prepare('SELECT COUNT(*) AS c FROM faturalar WHERE sube_id = 1').get().c;
    const ettn = 'aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb';

    const qrIlk = JSON.stringify({
      vkntckn: SENTETIK_VKN,
      avkntckn: ALICI_VKN,
      no: 'TST2026000000101',
      ettn,
      tarih: '05.12.2026',
      parabirimi: 'TRY',
      malhizmettoplam: '500,00',
      'hesaplanankdv(10)': '50,00',
      odenecek: '550,00'
    });

    const ilk = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA], qr: qrIlk });
    assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
    assert.equal(ilk.data.qr, true);
    assert.equal(ilk.data.durum, 'okunuyor');
    assert.equal((await okumaBitince(eczaci, ilk.data.id)).durum, 'bekliyor');

    const qrTekrar = JSON.stringify({
      vkntckn: SENTETIK_VKN,
      avkntckn: ALICI_VKN,
      no: 'TST2026000000101',
      ettn: `  ${ettn.toUpperCase()}  `,
      tarih: '05.12.2026',
      parabirimi: 'TRY',
      malhizmettoplam: '500,00',
      'hesaplanankdv(10)': '50,00',
      odenecek: '550,00'
    });

    const ikinci = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA], qr: qrTekrar });
    assert.equal(ikinci.status, 409, JSON.stringify(ikinci.data));

    const sonrakiToplam = db.prepare('SELECT COUNT(*) AS c FROM faturalar WHERE sube_id = 1').get().c;
    assert.equal(sonrakiToplam, oncekiToplam + 1);

    const eslesenler = db
      .prepare("SELECT id, ettn FROM faturalar WHERE sube_id = 1 AND lower(trim(COALESCE(ettn, ''))) = ?")
      .all(ettn);
    assert.equal(eslesenler.length, 1);
    assert.equal(eslesenler[0].id, ilk.data.id);

    const klasorler = fs.readdirSync(gorselKlasoru);
    assert.deepEqual(klasorler, [String(ilk.data.id)]);
  } finally {
    await s.kapat();
    fs.rmSync(gorselKlasoru, { recursive: true, force: true });
  }
});

test('foto fatura kabulunde ayni ETTN yerel OCR metni ile ikinci kez kaydedilmez', async () => {
  const gorselKlasoru = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-mukerrer-ocr-'));
  yapayZekayiKapat(gorselKlasoru);
  process.env.ECZAM_FATURA_KLASORU = gorselKlasoru;

  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const oncekiToplam = db.prepare('SELECT COUNT(*) AS c FROM faturalar WHERE sube_id = 1').get().c;
    const ettn = 'cccccccc-1111-4222-8333-dddddddddddd';

    const ilk = await eczaci.post('/api/faturalar', {
      sayfalar: [SAYFA],
      ocr_metin: ocrMetniOlustur(ettn)
    });
    assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
    assert.equal(ilk.data.okuyan, 'yerel-ocr');

    const ikinci = await eczaci.post('/api/faturalar', {
      sayfalar: [SAYFA],
      ocr_metin: ocrMetniOlustur(`  ${ettn.toUpperCase()}  `)
    });
    assert.equal(ikinci.status, 409, JSON.stringify(ikinci.data));

    const sonrakiToplam = db.prepare('SELECT COUNT(*) AS c FROM faturalar WHERE sube_id = 1').get().c;
    assert.equal(sonrakiToplam, oncekiToplam + 1);

    const eslesenler = db
      .prepare("SELECT id, ettn FROM faturalar WHERE sube_id = 1 AND lower(trim(COALESCE(ettn, ''))) = ?")
      .all(ettn);
    assert.equal(eslesenler.length, 1);
    assert.equal(eslesenler[0].id, ilk.data.id);

    const klasorler = fs.readdirSync(gorselKlasoru);
    assert.deepEqual(klasorler, [String(ilk.data.id)]);
  } finally {
    await s.kapat();
    fs.rmSync(gorselKlasoru, { recursive: true, force: true });
  }
});

test('sayfa yazılamazsa fatura ve yarım görseller kalmaz, aynı fatura tekrar gönderilebilir', async (t) => {
  const gorselKlasoru = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-yazma-'));
  yapayZekayiKapat(gorselKlasoru);
  process.env.ECZAM_FATURA_KLASORU = gorselKlasoru;
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const say = () => db.prepare('SELECT COUNT(*) AS sayi FROM faturalar').get().sayi;
    const once = say();
    const yaz = fs.writeFileSync;
    const disk = t.mock.method(fs, 'writeFileSync', (dosya, ...args) => {
      if (typeof dosya === 'string' && dosya.endsWith(`${path.sep}2.jpg`) && dosya.startsWith(gorselKlasoru + path.sep)) {
        throw new Error('Test: ikinci sayfa yazılamadı');
      }
      return yaz(dosya, ...args);
    });
    const govde = { sayfalar: [SAYFA, SAYFA2], ocr_metin: ocrMetniOlustur('eeeeeeee-1111-4222-8333-ffffffffffff', 'TST2026000000202') };
    const basarisiz = await eczaci.post('/api/faturalar', govde);
    disk.mock.restore();
    assert.equal(basarisiz.status, 500);
    assert.equal(say(), once);
    assert.deepEqual(fs.readdirSync(gorselKlasoru), []);

    const yeniden = await eczaci.post('/api/faturalar', govde);
    assert.equal(yeniden.status, 201, JSON.stringify(yeniden.data));
    assert.equal(say(), once + 1);
    assert.deepEqual(fs.readdirSync(path.join(gorselKlasoru, String(yeniden.data.id))).sort(), ['1.jpg', '2.jpg']);
  } finally {
    await s.kapat();
    fs.rmSync(gorselKlasoru, { recursive: true, force: true });
  }
});
