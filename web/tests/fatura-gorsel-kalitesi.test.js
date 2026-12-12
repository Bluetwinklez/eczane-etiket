const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const kaynak = fs.readFileSync(
  path.join(__dirname, '..', 'public', 'mobil', 'fatura-gorsel-kalitesi.js'),
  'utf8'
);

function yukle() {
  const pencere = {};
  pencere.window = pencere;
  vm.runInNewContext(kaynak, pencere);
  return pencere.FaturaGorselKalitesi;
}

function degerlendirSonuc(api, width, height, rgba) {
  const liste = api.degerlendir(width, height, rgba);
  assert.ok(Array.isArray(liste));
  return Array.from(liste);
}

function rgbaOlustur(genislik, yukseklik, pikselFn) {
  const veri = new Uint8ClampedArray(genislik * yukseklik * 4);
  for (let y = 0; y < yukseklik; y++) {
    for (let x = 0; x < genislik; x++) {
      const [r, g, b, a = 255] = pikselFn(x, y, genislik, yukseklik);
      const i = (y * genislik + x) * 4;
      veri[i] = r;
      veri[i + 1] = g;
      veri[i + 2] = b;
      veri[i + 3] = a;
    }
  }
  return veri;
}

test('DOM, ag veya depolama olmadan yalin VM ortaminda yuklenir', () => {
  const api = yukle();
  assert.equal(typeof api.degerlendir, 'function');
  assert.deepEqual(degerlendirSonuc(api, 1080, 1920), []);
});

test('rgba verilmezse yalnizca cozunurluk degerlendirilir', () => {
  const api = yukle();
  assert.deepEqual(degerlendirSonuc(api, 720, 1280), []);
  assert.deepEqual(degerlendirSonuc(api, 1280, 720), []);
  assert.deepEqual(degerlendirSonuc(api, 719, 1280), ['dusuk-cozunurluk']);
  assert.deepEqual(degerlendirSonuc(api, 1280, 719, null), ['dusuk-cozunurluk']);
  assert.deepEqual(degerlendirSonuc(api, 640, 480, undefined), ['dusuk-cozunurluk']);
});

test('yuksek kontrastli siyah yazi / beyaz sayfa gecer', () => {
  const api = yukle();
  const rgba = rgbaOlustur(192, 192, (x, y) => {
    const yaziSatiri = y % 16 >= 4 && y % 16 <= 6 && x >= 16 && x < 176;
    return yaziSatiri ? [18, 18, 18, 255] : [248, 248, 246, 255];
  });
  assert.deepEqual(degerlendirSonuc(api, 1080, 1920, rgba), []);
});

test('dusuk kontrastli sentetik gri goruntu yakalanir', () => {
  const api = yukle();
  const duzGri = rgbaOlustur(192, 192, () => [128, 128, 128, 255]);
  assert.deepEqual(degerlendirSonuc(api, 1080, 1920, duzGri), ['dusuk-kontrast']);

  const darAralikGri = rgbaOlustur(192, 192, (x) => {
    const v = 112 + (x % 36);
    return [v, v, v, 255];
  });
  assert.deepEqual(degerlendirSonuc(api, 1080, 1920, darAralikGri), ['dusuk-kontrast']);
});

test('hem dusuk cozunurluk hem dusuk kontrast birlikte doner', () => {
  const api = yukle();
  const gri = rgbaOlustur(160, 120, () => [140, 140, 140, 255]);
  assert.deepEqual(degerlendirSonuc(api, 480, 640, gri), ['dusuk-cozunurluk', 'dusuk-kontrast']);
});

test('%2/%98 histogram araligi aykiri gurultu piksellerine aldanmaz', () => {
  const api = yukle();
  const rgba = rgbaOlustur(100, 100, (x, y) => {
    const indeks = y * 100 + x;
    if (indeks < 100) return [0, 0, 0, 255]; // %1 siyah gurultu
    if (indeks < 200) return [255, 255, 255, 255]; // %1 beyaz gurultu
    return [132, 132, 132, 255];
  });
  assert.deepEqual(degerlendirSonuc(api, 1080, 1920, rgba), ['dusuk-kontrast']);
});

test('saydam pikseller kontrast hesabina katilmaz', () => {
  const api = yukle();
  const saydamUcDegerliGri = rgbaOlustur(100, 100, (x, y) => {
    if (y < 20) return [0, 0, 0, 0];
    if (y >= 80) return [255, 255, 255, 0];
    return [130, 130, 130, 255];
  });
  assert.deepEqual(degerlendirSonuc(api, 1080, 1920, saydamUcDegerliGri), ['dusuk-kontrast']);

  const tumuSaydam = rgbaOlustur(32, 32, () => [0, 0, 0, 0]);
  assert.deepEqual(degerlendirSonuc(api, 1080, 1920, tumuSaydam), []);
});

test('girdi rgba verisini degistirmez', () => {
  const api = yukle();
  const rgba = rgbaOlustur(64, 64, (x, y) => (y % 8 < 2 ? [10, 10, 10, 255] : [245, 245, 245, 255]));
  const kopya = Uint8ClampedArray.from(rgba);
  assert.deepEqual(degerlendirSonuc(api, 1080, 1920, rgba), []);
  assert.deepEqual(rgba, kopya);
});
