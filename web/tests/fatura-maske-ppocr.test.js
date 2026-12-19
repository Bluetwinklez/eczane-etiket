// Kişisel bilgi maskesi PP-OCRv5 ile: JPEG çözme, bit eşlem yazı, döndürülmüş kutu boyama, alıcıya özgü kural
// (yalnız alıcının adres, telefon, e-posta, TC ve VKN'si kapanır; kişi adı yerine eczane adı yazılır), termal fiş ve
// PP-OCR yüklenemezse tesseract yedeği. Görüntüler sentetiktir (tests/ornekler); ad ve numaralar uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../server/faturaKisiselMaske');
const sayfaOcr = require('../server/faturaSayfaOcr');
const { jpegGri } = require('../server/jpegGri');
const Y = require('../server/bitmapYazi');

const ORNEK = (ad) => fs.readFileSync(path.join(__dirname, 'ornekler', ad));
const TC = '23456789138';
const okunanMetin = async (png) => (await sayfaOcr.oku(M.pngCoz(png))).kelimeler.map((k) => k.metin).join(' ');

test('JPEG: temel JPEG gri tona çözülür; aşamalı ya da bozuk JPEG hata verir', () => {
  const r = jpegGri(ORNEK('fatura-maske-termal-fis.jpg'));
  assert.deepEqual([r.genislik, r.yukseklik], [896, 1600]);
  assert.equal(r.gri.length, 896 * 1600);
  // Arka plan koyu gri, fiş açık: köşe koyu, fiş ortası açık
  assert.ok(r.gri[5 * 896 + 5] < 130 && r.gri[400 * 896 + 600] > 200, `${r.gri[5 * 896 + 5]} ${r.gri[400 * 896 + 600]}`);
  assert.throws(() => jpegGri(Buffer.from([0xff, 0xd8, 0xff, 0xc2, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xff, 0xd9])), /aşamalı/);
  assert.throws(() => jpegGri(Buffer.from('bozuk')));
});

test('bit eşlem yazı: Türkçe büyük harfler işaretli, yazı kutuya sığar', () => {
  const [g, gh, i, ib, c, cc] = ['G', 'Ğ', 'I', 'İ', 'C', 'Ç'].map(Y.glif);
  assert.equal(g.length, Y.YUKSEKLIK);
  assert.deepEqual(g.slice(2, 9), gh.slice(2, 9));
  assert.ok(gh[0] && !g[0], 'Ğ şapkalı');
  assert.ok(ib[1] && !i[1], 'İ noktalı');
  assert.ok(cc[9] && !c[9], 'Ç çengelli');
  const glifler = Y.yaziHazirla('Tuğba Eczanesi');
  const yer = Y.yerlesim(glifler, 300, 40);
  assert.ok(yer.u0 >= 0 && yer.v0 >= 0 && yer.olcek * Y.YUKSEKLIK <= 40);
});

test('boyama: döndürülmüş beyaz kutu silinir ve içine yazı yazılır; siyah kutu kapanır, dışı değişmez', () => {
  const resim = { genislik: 200, yukseklik: 120, gri: new Uint8Array(200 * 120).fill(90) };
  M.boya(resim, [
    { kutu: { cx: 100, cy: 40, w: 150, h: 24, aci: 0.08 }, beyaz: true },
    { kutu: { cx: 100, cy: 95, w: 60, h: 10, aci: -0.05 }, beyaz: false }
  ], 'Deneme');
  const p = (x, y) => resim.gri[y * 200 + x];
  const beyazBolge = [];
  for (let y = 32; y < 48; y++) for (let x = 50; x < 150; x++) beyazBolge.push(p(x, y));
  assert.ok(beyazBolge.every((v) => v === 0 || v === 255) && beyazBolge.includes(0) && beyazBolge.includes(255));
  assert.equal(p(100, 95), 0);
  assert.equal(p(2, 2), 90);
  assert.equal(p(198, 118), 90);
});

test('kural: yalnız alıcının adresi, telefonu, e-postası, TC ve VKN\'si kapanır; satıcı bilgisi ve belge bilgisi kalır', () => {
  const metin = [
    'ORNEK ECZA DEPOSU A.S.', 'Deneme Mah. Ornek Cad. No:12', 'Tel: 0212 555 00 00', 'info@ornekdepo.com', 'VKN: 3456789012',
    '', 'SAYIN', 'DENEME ECZANESI', 'Ecz. AYSE ORNEK', 'Lale Mah. Gul Sok. No:7', 'ILCE / ISTANBUL', 'Tel: 0532 123 45 67',
    'E-posta: ayse@example.com', 'Vergi No: 4567890123', 'ETTN: 1b2c3d4e-5f60', 'Fatura No: ODP2026000004512'
  ].join('\n');
  const { metin: m, turler } = M.metniMaskele(metin);
  assert.deepEqual(m.split('\n').slice(6), ['SAYIN', 'DENEME ECZANESI', 'Ecz. [KISI]', '[ADRES]', '[ADRES]', '[TELEFON]',
    '[E-POSTA]', '[VKN]', 'ETTN: 1b2c3d4e-5f60', 'Fatura No: ODP2026000004512']);
  assert.deepEqual(m.split('\n').slice(0, 6), metin.split('\n').slice(0, 6), 'satıcı bloğu değişmez');
  assert.deepEqual(turler, ['vkn', 'telefon', 'eposta', 'kisi_adi', 'kisi_adresi']);
  // Eczane unvanıyla aynı satırdaki eczacı adı
  assert.equal(M.metniMaskele('SAYIN\nDENEME ECZANESI  Ecz. AYSE ORNEK').metin, 'SAYIN\nDENEME ECZANESI  Ecz. [KISI]');
  // TC her yerde kapanır
  assert.equal(M.metniMaskele(`Not: ${TC}`).metin, 'Not: [TC]');
});

test('gerçek yerel OCR (PP-OCRv5): eğik termal fiş JPEG; alıcı kapanır, eczacı adı yerine eczane adı yazılır', async () => {
  const { gorseller, turler } = await M.gorselleriMaskele([{ tur: 'image/jpeg', veri: ORNEK('fatura-maske-termal-fis.jpg') }], { eczaneAdi: 'Tuğba Eczanesi' });
  assert.deepEqual(turler, ['tc', 'telefon', 'eposta', 'kisi_adi', 'kisi_adresi']);
  const okunan = await okunanMetin(gorseller[0].veri);
  for (const gizli of [TC, 'AYSE', 'Lale', 'Gul Sok', 'example', '0532', '123 45']) assert.ok(!okunan.includes(gizli), `${gizli} görüntüde kalmamalı:\n${okunan}`);
  for (const kalir of ['ORNEK ECZA DEPOSU', '0212 555 00 00', '3456789012', 'ODP2026000004512', '12.11.2026', '1b2c3d4e', 'DENEME ECZANESI',
    'DENEME URUN', '600,00', '660,00']) {
    assert.ok(okunan.includes(kalir), `${kalir} okunmalı:\n${okunan}`);
  }
  // Çizilen eczane adı (bit eşlem yazıyı OCR küçük/büyük harf karışık okuyabilir)
  assert.ok(okunan.toLocaleUpperCase('tr-TR').includes('TUĞBA ECZANES'), okunan);
});

test('eczane adı yoksa "ECZANE" yazılır', async () => {
  const { gorseller } = await M.gorselleriMaskele([{ tur: 'image/jpeg', veri: ORNEK('fatura-maske-termal-fis.jpg') }]);
  const okunan = await okunanMetin(gorseller[0].veri);
  assert.match(okunan.toLocaleUpperCase('tr-TR'), /ECZANE(?!S)/, okunan);
});

test('PP-OCR yüklenemezse tesseract yedeği maskeler; PP-OCR okurken hata verirse belge gönderilmez', async (t) => {
  const { yukle, oku } = sayfaOcr;
  t.after(() => Object.assign(sayfaOcr, { yukle, oku }));
  sayfaOcr.yukle = async () => { throw new Error('model yok'); };
  const { turler } = await M.gorselleriMaskele([{ tur: 'image/png', veri: ORNEK('fatura-kisisel-bilgi.png') }]);
  assert.ok(turler.includes('tc') && turler.includes('telefon'), turler.join(','));
  sayfaOcr.yukle = yukle;
  sayfaOcr.oku = async () => { throw new Error('okuma hatası'); };
  await assert.rejects(M.gorselleriMaskele([{ tur: 'image/png', veri: ORNEK('fatura-kisisel-bilgi.png') }]), (e) => e.neden === 'ocr_calismadi');
});

// Soluk, buruşuk nokta vuruşlu fişte OCR'ın alıcı kutusunu bozuk okuması (sahte OCR ile birebir): "Ecz" -> "E",
// "ECZANE" -> "E ZANE", adres ve il satırı anahtar sözcüksüz, VD/VKN etiketi 11 haneyle tek parça.
function bozukSayfa() {
  const satir = (metin, y) => {
    let x = 20;
    const kelimeler = metin.split(' ').map((k) => {
      const w = { metin: k, x, y, genislik: k.length * 9, yukseklik: 14 };
      x += k.length * 9 + 7;
      return w;
    });
    return { metin, x: 20, y, genislik: x - 27, yukseklik: 14, kelimeler };
  };
  const satirlar = [
    satir('ORNEK ECZA DEPOSU A.S.', 10), satir('Tel: 0212 555 00 00', 30), satir('VKN: 3456789012', 50),
    satir('E ZANE AYSE ORNEK', 90), satir('E AYSE ORNEK', 110), satir('LALF MAI GUI SOI NOT', 130), satir('ILCF ISTANBVL', 150),
    satir(`TE3KK0KP0${TC}`, 170),
    satir('Fatura No: ODP2026000004512', 210), satir('DENEME URUN 20 MG TABLET 600,00', 240)
  ];
  const genislik = 400;
  const gri = new Uint8Array(genislik * 280).fill(255);
  for (const s of satirlar) for (const k of s.kelimeler) for (let y = k.y; y < k.y + k.yukseklik; y++) gri.fill(60, y * genislik + k.x, y * genislik + k.x + k.genislik);
  return { png: M.griPngYaz({ genislik, yukseklik: 280, gri }), satirlar };
}

test('bozuk okunan alıcı kutusu: eczane satırı bulanık bulunur, tek beyaz ad kutusu, kalan satırlar siyah', async () => {
  const sayfa = bozukSayfa();
  const b = M.satirlariTara(sayfa.satirlar);
  const tur = (i) => [...new Set(b[i].map((x) => x.tur))].join(',');
  assert.deepEqual(sayfa.satirlar.map((_, i) => tur(i)), ['', '', '', 'kisi_adi', 'kisi_adi', 'kisi_adresi', 'kisi_adresi', 'tc', '', '']);
  const { gorseller } = await M.gorselleriMaskele([{ tur: 'image/png', veri: sayfa.png }], { ocr: async () => sayfa, eczaneAdi: 'Deneme' });
  const cikti = M.pngCoz(gorseller[0].veri);
  const degerler = (s) => {
    const d = new Set();
    for (let y = s.y; y < s.y + s.yukseklik; y++) for (let x = s.x; x < s.x + s.genislik; x++) d.add(cikti.gri[y * cikti.genislik + x]);
    return d;
  };
  for (const i of [5, 6, 7]) assert.deepEqual([...degerler(sayfa.satirlar[i])], [0], `${sayfa.satirlar[i].metin} siyah olmalı`);
  for (const i of [3, 4]) {
    const d = degerler(sayfa.satirlar[i]);
    assert.ok(!d.has(60) && d.has(255) && d.has(0), `${sayfa.satirlar[i].metin}: beyaz zemin + eczane adı`);
  }
  for (const i of [0, 1, 2, 8, 9]) assert.ok(degerler(sayfa.satirlar[i]).has(60), `${sayfa.satirlar[i].metin} korunmalı`);
});

test('alıcı bloğunda etiketten ayrı okunan numara kutusu da kapanır; sağ sütundaki belge bilgisi kalır', () => {
  const satir = (y, ...parcalar) => {
    const kelimeler = parcalar.flatMap(([metin, x0]) => {
      let x = x0;
      return metin.split(' ').map((k) => {
        const w = { metin: k, x, y, genislik: k.length * 9, yukseklik: 14 };
        x += k.length * 9 + 7;
        return w;
      });
    });
    const x = Math.min(...kelimeler.map((k) => k.x));
    const x1 = Math.max(...kelimeler.map((k) => k.x + k.genislik));
    return { metin: kelimeler.map((k) => k.metin).join(' '), x, y, genislik: x1 - x, yukseklik: 14, kelimeler };
  };
  // Numara bir hane yanlış okunmuş (sağlama tutmaz), etiket bozuk: tek başına hiçbir kurala uymaz
  const satirlar = M.sutunlaraBol([
    satir(10, ['ORNEK ECZA DEPOSU A.S.', 20]), satir(30, ['VKN: 3456789012', 20]),
    satir(70, ['E ZANE AYSE ORNEK', 20]), satir(90, ['E AYSE ORNEK', 20]), satir(110, ['LALF MAI GUI SOI NOT YENI', 20]),
    satir(130, ['TE3KK0KP0', 20], ['23456789139', 200], ['Fatura No: ODP2026000004512', 520]),
    satir(170, ['DENEME URUN 20 MG TABLET 600,00', 20])
  ]);
  const b = M.satirlariTara(satirlar);
  const tur = (metin) => [...new Set(b[satirlar.findIndex((s) => s.metin === metin)].map((x) => x.tur))].join(',');
  assert.equal(tur('TE3KK0KP0'), 'kisi_adresi');
  assert.equal(tur('23456789139'), 'vkn');
  assert.equal(tur('Fatura No: ODP2026000004512'), '');
  assert.equal(tur('VKN: 3456789012'), '');
});
