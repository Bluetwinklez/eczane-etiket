// Öğrenen okumanın sunucudaki yerel ayrıştırması tarayıcıyla aynı metni görür: maskeleme OCR'ının döndürdüğü metin,
// tarayıcı işçisinin satır dizme ve metin kurma işlevleriyle (satirlaraDiz + sayfaMetni) kurulur. Termal depo fişinde
// fatura no (16 karakterli e-belge numarası), toplam, KDV ve ürün satırı sunucu yolunda da doğru okunur. Veri sentetiktir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const M = require('../server/faturaKisiselMaske');
const sayfaOcr = require('../server/faturaSayfaOcr');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');

const PUBLIC = path.join(__dirname, '..', 'public');
function isciIc() {
  const kapsam = {};
  vm.runInNewContext(fs.readFileSync(path.join(PUBLIC, 'js', 'fatura-ocr-isci.js'), 'utf8'), { self: kapsam });
  return kapsam.FaturaOcrIsci._ic;
}
function ocrIc() {
  const pencere = {};
  pencere.window = pencere;
  vm.runInNewContext(fs.readFileSync(path.join(PUBLIC, 'js', 'fatura-ocr.js'), 'utf8'), pencere);
  return pencere.FaturaOCR._ic;
}
const I = isciIc();
const O = ocrIc();

// Sentetik termal depo fişi: her satır [x, metin] sütunları; sayfa 1,2° eğik, PP-OCR kutusu gibi { x, y, w, h, aci, metin }
const FIS = [
  [[20, 'ORNEK ECZA DEPOSU A.S.']],
  [[20, 'Deneme V.D. VKN : 1234567890']],
  [[20, 'SAYIN DENEME ECZANESI']],
  [[20, 'Belge No :'], [200, '1029384756']],
  [[20, 'ORN2026000000123']],
  [[20, 'Fatura Tarihi :'], [240, '18.12.2026']],
  [[20, 'PSF'], [90, 'Miktar'], [190, 'Ecz. Kari'], [330, 'DSF'], [400, 'Iskonto'], [520, 'KDV'], [590, 'Tutar']],
  [[20, 'MISINTU 20MG ENJ/INF COZ ICIN TOZ']],
  [[20, '2.862,50'], [130, '1'], [170, '572,50'], [270, '2.290,00'], [400, '22,68'], [490, '%10'], [570, '2.267,32']],
  [[20, 'Teslimat'], [160, '10913620']],
  [[20, 'Toplam'], [520, '2.267,32']],
  [[20, 'Kdv'], [540, '226,73']],
  [[20, 'Genel'], [520, '2.494,05']],
  [[20, 'Ortalama Vade'], [260, '18.01.2027']],
  [[20, '%10 Kdv Mtr'], [230, '2.267,32'], [380, 'Kdv'], [450, '226,73']]
];
const ACI = (1.2 * Math.PI) / 180;
function kutular() {
  const cikti = [];
  FIS.forEach((sutunlar, i) => {
    for (const [x, metin] of sutunlar) {
      const w = metin.length * 11 + 8;
      // Aynı satırdaki kutuların yüksekliği ve dikey yeri biraz oynar (gerçek okumadaki gibi)
      const h = 26 + (x % 3);
      cikti.push({ x, y: 40 + i * 42 + Math.tan(ACI) * x + ((x / 10) % 3), w, h, aci: ACI, metin, guven: 0.93 });
    }
  });
  // Okuma sırası metin bulmanın sırasıdır, satır sırası değil
  return cikti.reverse();
}

// Tarayıcının ocr_metin olarak gönderdiği sayfa metni: işçi satırları + fatura-ocr.js paddleSatirlari (eski kurulum)
function tarayiciMetni(k) {
  return O.paddleSatirlari(I.satirlaraDiz(k.map((x) => ({ ...x }))), 0.5).map((s) => s.metin).join('\n').trim();
}

test('aynı kutulardan tarayıcı metni ile sunucu metni birebir aynı', () => {
  const k = kutular();
  const beklenen = tarayiciMetni(k);
  assert.equal(beklenen.split('\n').length, FIS.length);
  assert.equal(I.sayfaMetni(I.satirlaraDiz(k)), beklenen);
  assert.equal(sayfaOcr.kutuMetni(k), beklenen);
  // Kutular değişmez (maskeleme aynı kutuları kullanır)
  assert.deepEqual(k, kutular());
});

test('maskeleme OCR metni tarayıcıyla aynı; termal fişte fatura no, toplam, KDV ve ürün satırı doğru', async (t) => {
  const k = kutular();
  const { yukle, oku } = sayfaOcr;
  t.after(() => Object.assign(sayfaOcr, { yukle, oku }));
  const genislik = 720;
  const yukseklik = 760;
  const resim = { genislik, yukseklik, gri: new Uint8Array(genislik * yukseklik).fill(255) };
  sayfaOcr.yukle = async () => {};
  // Maske kelime kutularıyla çalışır (kutu başına bir kelime yeter); metin tarayıcı işlevleriyle kurulur
  sayfaOcr.oku = async () => ({
    kelimeler: k.map((x) => ({ metin: x.metin, kutu: { cx: x.x + x.w / 2, cy: x.y + x.h / 2, w: x.w, h: x.h, aci: x.aci } })),
    metin: sayfaOcr.kutuMetni(k),
    egim: ACI,
    yon: 0,
    resim
  });
  const { metin } = await M.gorselleriMaskele([{ tur: 'image/png', veri: M.griPngYaz(resim) }]);
  assert.equal(metin, `--- SAYFA 1 ---\n${tarayiciMetni(k)}`);

  const r = metindenFaturaCoz(metin);
  assert.equal(r.baslik.fatura_no, 'ORN2026000000123');
  assert.equal(r.baslik.tarih, '2026-12-18');
  assert.equal(r.baslik.toplam, 2494.05);
  assert.equal(r.baslik.kdv, 226.73);
  assert.equal(r.baslik.kdv_haric, 2267.32);
  assert.deepEqual(r.kalemler.map((x) => [x.urun_adi, x.miktar, x.tutar, x.kdv_orani]), [['MISINTU 20MG ENJ/INF COZ ICIN TOZ', 1, 2267.32, 10]]);
  // Tarayıcı yolu (ocr_metin) aynı sonucu verir
  assert.deepEqual(metindenFaturaCoz(`--- SAYFA 1 ---\n${tarayiciMetni(k)}`), r);
});

test('fatura no: 16 karakterli e-belge numarası başka uzun numaralardan önce gelir', () => {
  const no = (metin) => metindenFaturaCoz(metin).baslik.fatura_no;
  assert.equal(no('Belge No : 1029384756\nTarih 18.12.2026\nABC2026000000045'), 'ABC2026000000045');
  assert.equal(no('Fatura No: 556677\nFatura: abc2026000000046 tarih 18.12.2026'), 'ABC2026000000046');
  // İrsaliye/sipariş numarası fatura numarası sayılmaz; harfsiz 16 hane e-belge numarası değildir
  assert.equal(no('Fatura No : 1029384756\nİrsaliye No: IRS2026000000001'), '1029384756');
  assert.equal(no('Fatura No : 1029384756\nSipariş: SIP2026000000002'), '1029384756');
  assert.equal(no('Fatura No : 1029384756\nRef 1112026000000003'), '1029384756');
  // e-Fatura numarası zaten okunduysa değişmez
  assert.equal(no('Fatura No: DNM2026000000705\nABC2026000000045'), 'DNM2026000000705');
});

test('sunucu PP-OCR okuması kutu metnini de döndürür (gerçek model, sentetik fiş)', async () => {
  const { jpegGri } = require('../server/jpegGri');
  const r = await sayfaOcr.oku(jpegGri(fs.readFileSync(path.join(__dirname, 'ornekler', 'fatura-maske-termal-fis.jpg'))));
  assert.equal(typeof r.metin, 'string');
  assert.ok(r.metin.split('\n').length >= 5, r.metin);
  assert.ok(!/ {2}/.test(r.metin), 'sütun ayracı tarayıcıdaki gibi tek boşluğa iner');
});
