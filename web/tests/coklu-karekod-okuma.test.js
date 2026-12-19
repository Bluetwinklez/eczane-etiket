const test = require('node:test');
const assert = require('node:assert/strict');
const Z = require('../public/mobil/vendor/zxing.min.js');
const {
  dosemeler, adayBolgeler, cokluCoz, okuyucuKur, gri, uyarlanirKontrast,
  kareKalitesiOlc, hareketOlc, dinamikKenarHesapla, ekranKoordinati, kodCokKucukMu, bildir
} = require('../public/mobil/raf-sayim-tarayici.js');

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

test('görüntü kalitesi uyarıları: düşük ışık, yansıma, bulanık, hızlı hareket ve çok küçük kod', () => {
  const karanlik = new Uint8ClampedArray(320 * 240).fill(18);
  assert.equal(kareKalitesiOlc(karanlik, 320, 240).uyari, 'dusuk_isik');

  const parlak = new Uint8ClampedArray(320 * 240).fill(250);
  assert.equal(kareKalitesiOlc(parlak, 320, 240).uyari, 'yansima');

  const bulanik = new Uint8ClampedArray(320 * 240).fill(130);
  assert.equal(kareKalitesiOlc(bulanik, 320, 240).uyari, 'bulanik');

  const k1 = kareKalitesiOlc(karanlik, 320, 240);
  const k2 = kareKalitesiOlc(parlak, 320, 240);
  assert.ok(hareketOlc(k1.ornek, k2.ornek) > 26, 'büyük sahne değişimi hızlı hareket verir');
  assert.equal(hareketOlc(k1.ornek, k1.ornek), 0);

  assert.equal(kodCokKucukMu([{ x: 100, y: 100 }, { x: 120, y: 100 }, { x: 120, y: 120 }], 1280, 720), true);
  assert.equal(kodCokKucukMu([{ x: 100, y: 100 }, { x: 260, y: 100 }, { x: 260, y: 260 }], 1280, 720), false);
});

test('uyarlanır kontrast düşük kontrastlı DataMatrix görüntüsünü okunabilir kılar', () => {
  const { parlaklik, genislik, yukseklik } = rafGoruntusu([KODLAR[0]], { genislik: 480, yukseklik: 480, modul: 7 });
  // Kontrastı yapay olarak 105–145 aralığına sıkıştır
  const soluk = new Uint8ClampedArray(parlaklik.length);
  for (let i = 0; i < parlaklik.length; i++) soluk[i] = Math.round(105 + (parlaklik[i] / 255) * 40);
  const gerilmis = uyarlanirKontrast(soluk);
  let min = 255;
  let max = 0;
  for (let i = 0; i < gerilmis.length; i++) {
    if (gerilmis[i] < min) min = gerilmis[i];
    if (gerilmis[i] > max) max = gerilmis[i];
  }
  assert.ok(max - min >= 200, 'kontrast gerilerek dinamik aralık açılır');
  const sonuclar = cokluCoz(Z, okuyucuKur(Z), soluk, genislik, yukseklik, { kontrastDene: true });
  assert.ok(sonuclar.some((s) => s.metin === KODLAR[0]), 'uyarlanır kontrast ile kod çözülür');
});

test('dinamik çözünürlük, tekli mod ve durağan bölge önbelleği çalışır', () => {
  assert.equal(dinamikKenarHesapla(1280, 350), 1120);
  assert.equal(dinamikKenarHesapla(800, 60), 960);
  assert.equal(dinamikKenarHesapla(640, 400), 640);

  const { parlaklik, genislik, yukseklik } = rafGoruntusu(KODLAR);
  const okuyucu = okuyucuKur(Z);
  const tekli = cokluCoz(Z, okuyucu, parlaklik, genislik, yukseklik, { mod: 'tekli' });
  assert.equal(tekli.length, 1, 'tekli mod en çok bir kod döndürür');

  const onbellek = [];
  const ilk = cokluCoz(Z, okuyucu, parlaklik, genislik, yukseklik, { onbellek, simdi: 1000 });
  assert.equal(ilk.length, 4);
  assert.ok(onbellek.length > 0, 'çözülen bölgeler önbelleğe yazılır');
  let dmCagri = 0;
  const sahteOkuyucu = {
    tam: okuyucu.tam,
    dm: { decode: () => { dmCagri++; throw new Error('yeniden çözülmemeli'); }, reset() {} }
  };
  const ikinci = cokluCoz(Z, sahteOkuyucu, parlaklik, genislik, yukseklik, { butun: false, onbellek, simdi: 1200 });
  assert.equal(ikinci.length, onbellek.length, 'durağan bölgeler önbellekten taşınır');
  assert.equal(dmCagri, 0, 'aynı durağan bölge gereksiz yere yeniden analiz edilmez');
});

test('ekranKoordinati object-fit cover kırpması ve yakınlaştırmayı doğru eşler', () => {
  // 1920x1080 video, 390x844 dikey ekrana cover ile yerleştiğinde merkez tam merkeze gelir
  const merkez = ekranKoordinati({ x: 960, y: 540 }, { videoW: 1920, videoH: 1080, gorunumW: 390, gorunumH: 844, fit: 'cover' });
  assert.ok(Math.abs(merkez.x - 195) < 0.5 && Math.abs(merkez.y - 422) < 0.5);
  // 2x yakınlaştırmada merkez yine merkezde kalır, dış noktalar uzaklaşır
  const yakin = ekranKoordinati({ x: 1060, y: 540 }, { videoW: 1920, videoH: 1080, gorunumW: 390, gorunumH: 844, fit: 'cover', yakinlastirma: 2 });
  const normal = ekranKoordinati({ x: 1060, y: 540 }, { videoW: 1920, videoH: 1080, gorunumW: 390, gorunumH: 844, fit: 'cover', yakinlastirma: 1 });
  assert.ok(yakin.x > normal.x);
});

test('sessiz modda titreşim ve ses üretilmez', () => {
  const eskiNav = globalThis.navigator;
  let titresimSayisi = 0;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { vibrate: () => { titresimSayisi++; } }
  });
  try {
    bildir('yeni', { ses: true, titresim: true, sessiz: true });
    assert.equal(titresimSayisi, 0);
    bildir('yeni', { ses: false, titresim: true, sessiz: false });
    assert.equal(titresimSayisi, 1);
  } finally {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: eskiNav });
  }
});
