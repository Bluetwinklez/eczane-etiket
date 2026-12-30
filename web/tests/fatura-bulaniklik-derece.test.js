'use strict';
// Bulanıklık derecesi: keskin, hafif, ağır, boş sayfa. Yalnız sentetik piksel (kalem satırı benzeri çizgiler).
const test = require('node:test');
const assert = require('node:assert/strict');
require('../public/mobil/fatura-gorsel-kalitesi.js');

const K = globalThis.FaturaGorselKalitesi;
const N = 384;

// Harf benzeri, 2-4 piksellik dik ve yatay çizgiler
function sayfa({ sigma = 0, kagit = 245, yazi = 25, gurultu = 0, olcek = 1, bos = false } = {}) {
  let a = new Float64Array(N * N).fill(kagit);
  if (!bos) {
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        const u = Math.floor(x / olcek) % 12;
        const v = Math.floor(y / olcek) % 30;
        if (v < 14 && (u < 2 || (u < 8 && (v < 2 || v === 7 || v === 8)))) a[y * N + x] = yazi;
      }
    }
  }
  if (sigma) {
    const r = Math.ceil(3 * sigma);
    const cekirdek = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
    const toplam = cekirdek.reduce((t, v) => t + v, 0);
    for (const yatay of [true, false]) {
      const b = new Float64Array(N * N);
      for (let y = 0; y < N; y++) {
        for (let x = 0; x < N; x++) {
          let t = 0;
          for (let k = -r; k <= r; k++) {
            const xx = yatay ? Math.min(N - 1, Math.max(0, x + k)) : x;
            const yy = yatay ? y : Math.min(N - 1, Math.max(0, y + k));
            t += a[yy * N + xx] * cekirdek[k + r];
          }
          b[y * N + x] = t / toplam;
        }
      }
      a = b;
    }
  }
  let z = 12345;
  const rasgele = () => (z = (z * 16807) % 2147483647) / 2147483647;
  const veri = new Uint8ClampedArray(N * N * 4);
  a.forEach((v, i) => {
    const g = v + (gurultu ? gurultu * Math.sqrt(-2 * Math.log(rasgele())) * Math.cos(2 * Math.PI * rasgele()) : 0);
    veri.set([g, g, g, 255], i * 4);
  });
  return { genislik: N, yukseklik: N, veri };
}

const kodlar = (g) => K.analiz(g, { kaynakGenislik: 1800, kaynakYukseklik: 1350 }).uyarilar.filter((k) => k.includes('bulanik'));
const DURUMLAR = [
  ['normal', {}], ['büyük punto', { olcek: 3 }], ['soluk ama keskin', { kagit: 215, yazi: 135 }],
  ['loş ve keskin', { kagit: 120, yazi: 35 }]
];

for (const [ad, secenek] of DURUMLAR) {
  for (const gurultu of [0, 3, 6]) {
    test(`${ad}, gürültü ${gurultu}: keskin sorulmaz, hafif bulanık yumuşak, ağır bulanık kesin uyarılır`, () => {
      const olc = (sigma) => kodlar(sayfa({ ...secenek, gurultu, sigma }));
      assert.deepEqual(olc(0), []);
      assert.deepEqual(olc(1.5), ['biraz-bulanik']);
      assert.deepEqual(olc(4), ['bulanik']);
    });
  }
}

test('çok ağır bulanık yazılı sayfa boş sayfadan ayrılır; boş ve gölgeli boş sayfa uyarılmaz', () => {
  assert.deepEqual(kodlar(sayfa({ sigma: 8 })), ['bulanik']);
  for (const gurultu of [0, 3, 6]) {
    assert.deepEqual(kodlar(sayfa({ bos: true, gurultu })), []);
    assert.equal(K.keskinlik(sayfa({ bos: true, gurultu })), null);
  }
  const golgeli = sayfa({ bos: true });
  for (let i = 0; i < N * N; i++) golgeli.veri.fill(245 - Math.round((90 * ((i % N) + Math.floor(i / N))) / (2 * N)), i * 4, i * 4 + 3);
  assert.equal(K.keskinlik(golgeli), null);
});

test('hafif bulanık uyarı metni gönderime izin verdiğini söyler', () => {
  const s = K.analiz(sayfa({ sigma: 1.5 }), { kaynakGenislik: 1800, kaynakYukseklik: 1350 });
  assert.ok(K.mesajlar(s).some((m) => m.startsWith('Görüntü biraz bulanık') && m.includes('gönderebilirsiniz')));
});

// Dar fiş: yazı yalnız üstte ve altta, orta boş. El titremesi tek yönde bulanıklaştırır.
function fis(sigma) {
  const W = 1000;
  const H = 1800;
  const veri = new Uint8ClampedArray(W * H * 4).fill(255);
  const koyu = (x, y) => {
    if (y > 520 && y < 1280) return 0;
    const u = Math.floor(x) % 12;
    const v = y % 30;
    return v < 14 && (u < 2 || (u < 8 && (v < 2 || v === 7 || v === 8))) ? 1 : 0;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let t = 0;
    let agirlik = 0;
    for (let k = -3 * sigma; k <= 3 * sigma; k++) {
      const a = sigma ? Math.exp(-(k * k) / (2 * sigma * sigma)) : 1;
      t += a * koyu(x, Math.min(H - 1, Math.max(0, y + k)));
      agirlik += a;
    }
    const g = 245 - (220 * t) / agirlik;
    const i = (y * W + x) * 4;
    veri[i] = veri[i + 1] = veri[i + 2] = g;
  }
  return { genislik: W, yukseklik: H, veri };
}
test('dar fiş: ortası boş olsa da titremiş yazı bulanık sayılır, keskin yazı sayılmaz', () => {
  const kod = (sigma) => {
    const sayfaTam = fis(sigma);
    return K.analiz(sayfa(), { kaynakGenislik: 1000, kaynakYukseklik: 1800, detay: sayfaTam }).uyarilar.filter((k) => k.includes('bulanik'));
  };
  assert.deepEqual(kod(0), []);
  assert.deepEqual(kod(3), ['bulanik']);
});
