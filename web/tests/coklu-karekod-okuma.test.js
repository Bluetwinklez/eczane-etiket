const test = require('node:test');
const assert = require('node:assert/strict');
const Z = require('../public/mobil/vendor/zxing.min.js');
const { dosemeler, adayBolgeler, cokluCoz, okuyucuKur, gri } = require('../public/mobil/raf-sayim-tarayici.js');

const GS = '\x1d';
// Rafta yan yana dört kutu: her birinin GS1 DataMatrix karekodu (kare sembol, ITS karekodu gibi)
const KODLAR = [
  `${GS}010869950401001221SERI0001${GS}17270301${GS}10LOT1`,
  `${GS}010869950401002921SERI0002${GS}17260101`,
  `${GS}010869950401003621SERI0003${GS}10L3`,
  `${GS}010869950401004321SERI0004${GS}10L4`
];

function rafGoruntusu(kodlar, { genislik = 960, yukseklik = 720, modul = 7 } = {}) {
  const parlaklik = new Uint8ClampedArray(genislik * yukseklik).fill(235);
  const yazici = new Z.DataMatrixWriter();
  const ipucu = new Map([[Z.EncodeHintType.DATA_MATRIX_SHAPE, Z.DataMatrixSymbolShapeHint.FORCE_SQUARE]]);
  kodlar.forEach((metin, i) => {
    const matris = yazici.encode(metin, Z.BarcodeFormat.DATA_MATRIX, 0, 0, ipucu);
    const ox = 60 + (i % 2) * (genislik / 2);
    const oy = 60 + Math.floor(i / 2) * (yukseklik / 2);
    for (let y = 0; y < matris.getHeight(); y++) {
      for (let x = 0; x < matris.getWidth(); x++) {
        if (!matris.get(x, y)) continue;
        for (let dy = 0; dy < modul; dy++) for (let dx = 0; dx < modul; dx++) parlaklik[(oy + y * modul + dy) * genislik + ox + x * modul + dx] = 20;
      }
    }
  });
  return { parlaklik, genislik, yukseklik };
}

test('döşemeler kareyi örtüşerek kaplar', () => {
  const d = dosemeler(1000, 600, [1, 2, 3]);
  assert.equal(d.length, 1 + 4 + 9);
  assert.deepEqual(d[0], { x: 0, y: 0, w: 1000, h: 600 });
  for (const b of d) assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 1000 && b.y + b.h <= 600, JSON.stringify(b));
  // 2×2 döşemeler yan yana örtüşür (kenardaki kod iki döşemeye de girer)
  assert.ok(d[1].x + d[1].w > d[2].x);
  assert.equal(d[4].x + d[4].w, 1000);
  assert.equal(d[4].y + d[4].h, 600);
});

test('tek karede birden çok DataMatrix: aday bölgelerle hepsi, her biri bir kez okunur', () => {
  const { parlaklik, genislik, yukseklik } = rafGoruntusu(KODLAR);
  const okuyucu = okuyucuKur(Z);
  const yalnizButun = cokluCoz(Z, okuyucu, parlaklik, genislik, yukseklik, { aday: false });
  assert.ok(yalnizButun.length <= 1, 'tek okuyucu bütün karede en çok bir kod verir');
  assert.equal(adayBolgeler(parlaklik, genislik, yukseklik).length, 4, 'her kutunun karekodu ayrı bölge');
  const hepsi = cokluCoz(Z, okuyucu, parlaklik, genislik, yukseklik, { ekBolgeler: dosemeler(genislik, yukseklik, [2]) });
  assert.deepEqual(hepsi.map((s) => s.metin).sort(), [...KODLAR].sort());
  // Noktalar bütün karenin koordinatında: dördüncü kod sağ alt çeyrekte
  const sagAlt = hepsi.find((s) => s.metin.includes('SERI0004'));
  assert.ok(sagAlt.noktalar.length >= 3 && sagAlt.noktalar.every((p) => p.x > genislik / 2 && p.y > yukseklik / 2), JSON.stringify(sagAlt.noktalar));
  const GS1 = require('../public/mobil/gs1.js');
  assert.deepEqual(hepsi.map((s) => GS1.karekodCoz(s.metin).seri_no).sort(), ['SERI0001', 'SERI0002', 'SERI0003', 'SERI0004']);
});

test('boş ya da düz zeminde aday bölge çıkmaz, yazı satırı karekod sayılmaz', () => {
  const bos = new Uint8ClampedArray(320 * 240).fill(200);
  assert.deepEqual(adayBolgeler(bos, 320, 240), []);
  // Uzun ince çizgili şerit (yazı satırı benzeri)
  const serit = new Uint8ClampedArray(320 * 240).fill(230);
  for (let y = 100; y < 116; y++) for (let x = 10; x < 310; x++) if (x % 4 < 2) serit[y * 320 + x] = 20;
  assert.deepEqual(adayBolgeler(serit, 320, 240), []);
});

test('ZXing sayısal DataMatrix içeriğini düz barkoddan ayırt etmek için sembol türünü korur', () => {
  const metin = '8699504010012';
  const { parlaklik, genislik, yukseklik } = rafGoruntusu([metin]);
  const okumalar = cokluCoz(Z, okuyucuKur(Z), parlaklik, genislik, yukseklik);
  assert.ok(okumalar.some((o) => o.metin === metin && o.dataMatrix));
});

test('RGBA kareden parlaklık', () => {
  const rgba = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 255]);
  assert.deepEqual([...gri(rgba, 3, 1)], [255, 0, 63]);
});
