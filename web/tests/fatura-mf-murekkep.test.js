// Metin bulmanın tümüyle kaçırdığı MF rakamı: hücrede mürekkep varsa satırın MF'si "okunamadı" olur, sayı uydurulmaz.
// Tablo çizgisi, gölgeli satır, kalem ve kaşe çizgisi, kısa tire ve eğim temiz satırı işaretletmez. Görüntüler burada çizilir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { ic, kutuMetni } = require('../server/faturaSayfaOcr');
const { metindenFaturaCoz, alanKaynaklari } = require('../server/faturaMetinCoz');

const [W, H] = [900, 420];
// Sütun aralıkları (düz sayfada): ad, barkod, miktar, MF, birim, fiyat, KDV, tutar
const CIZGI = [40, 300, 430, 500, 545, 610, 700, 760, 860];
const SATIR = 30, UST = 90;
const dikdortgen = (x, y, w, h) => (u, v) => u >= x && u < x + w && v >= y && v < y + h;
const RAKAM = {
  1: (x, y) => [dikdortgen(x + 3, y, 2, 11), dikdortgen(x + 1, y + 2, 2, 2)],
  2: (x, y) => [dikdortgen(x, y, 7, 2), dikdortgen(x + 5, y, 2, 6), dikdortgen(x, y + 5, 7, 2), dikdortgen(x, y + 5, 2, 6), dikdortgen(x, y + 9, 7, 2)]
};

// mf: satır başına yazılan rakam ya da null. ek: (u, v) => 0..1 koyuluk. egim: radyan
function sayfa(mf, { ek = () => 0, egim = 0, cizgi = true } = {}) {
  const sekiller = [];
  const duz = [['ÜRÜN ADI', 45, 60], ['BARKOD', 305, 55], ['MİKTAR', 435, 55], ['MF', 508, 25], ['BİRİM', 550, 45], ['BİRİM FİYAT', 615, 80], ['KDV %', 703, 50], ['TUTAR', 765, 50]]
    .map(([metin, x, w]) => ({ metin, x, w, y: UST - 26, h: 24 }));
  mf.forEach((m, i) => {
    const y = UST + i * SATIR;
    const orta = y + 9;
    sekiller.push(...RAKAM[2](485, orta)); // miktar
    if (m) sekiller.push(...RAKAM[m](530, orta));
    sekiller.push(dikdortgen(552, orta, 40, 11)); // birim yazısı
    for (const [metin, x, w] of [[`SENT URUN ${'ABCDEFGH'[i]} KREM 30 G`, 45, 180], [`86900000011${10 + i}`, 303, 110], ['2', 480, 17], ['KUTU', 548, 48], ['10,00', 650, 45], ['%10', 715, 40], ['20,00', 805, 50]]) {
      duz.push({ metin, x, w, y: y + 2, h: 25 });
    }
  });
  const alt = UST + mf.length * SATIR;
  const koyuluk = (u, v) => {
    if (sekiller.some((s) => s(u, v))) return 1;
    if (cizgi && v >= UST - 30 && v < alt + 1 && (CIZGI.some((x) => u >= x && u < x + 1) || (v >= UST && (v - UST) % SATIR < 1 && u > 40 && u < 860))) return 0.8;
    return ek(u, v);
  };
  const [c, s] = [Math.cos(egim), Math.sin(egim)];
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 4;
    data[o] = data[o + 1] = data[o + 2] = 250 - 220 * koyuluk(x * c + y * s, y * c - x * s);
  }
  const kutular = duz.map(({ metin, x, y, w, h }) => {
    const [u, v] = [x + w / 2, y + h / 2];
    return { metin, x: u * c - v * s - w / 2, y: u * s + v * c - h / 2, w, h, aci: egim, guven: 0.99 };
  });
  return { img: { data, width: W, height: H }, kutular };
}
const BASLIK = 'SENTETİK DEPO A ECZA DEPOSU A.Ş. e-FATURA\nFatura No: SNT2026000000901\nVKN: 1234567890 Fatura Tarihi: 18.12.2026\n';
const oku = (mf, secenek) => {
  const { img, kutular } = sayfa(mf, secenek);
  const ek = ic().okunmamisMfBul(kutular, img);
  return { ek, r: metindenFaturaCoz(BASLIK + kutuMetni([...kutular, ...ek]), null), kutular };
};

for (const [ad, secenek] of Object.entries({ duz: {}, egik: { egim: 0.05 }, tersEgik: { egim: -0.06 }, cizgisiz: { cizgi: false }, golgeli: { ek: (u, v) => (Math.floor((v - UST) / SATIR) % 2 ? 0.2 : 0) } })) {
  test(`kaçan MF rakamı satırı "okunamadı" yapar, boş satırlar temiz kalır (${ad})`, () => {
    const { ek, r } = oku([null, 1, null, 2, null, 1], secenek);
    assert.equal(ek.length, 3);
    assert.deepEqual(r.kalemler.map((k) => [k.miktar, k.mf || null]), Array(6).fill([2, null]), 'hiçbir satıra sayı uydurulmaz');
    assert.deepEqual(r.kaynak.uyarilar.filter((u) => /mal fazlası kesin okunamadı/.test(u)).map((u) => u.slice(0, 8)), ['2. satır', '4. satır', '6. satır']);
    // Kendiliğinden stok girişini durduran kontrol işareti (faturaOtomatikStok)
    assert.deepEqual(alanKaynaklari(r, { yol: 'ocr' }).satirlar.filter((s) => s.alan === 'mf' && s.kontrol).map((s) => s.kalem_sira), [2, 4, 6]);
  });
}

test('mürekkep olsa da rakam olmayan iz temiz satırı işaretlemez', () => {
  const bos = [null, null, null, null, null, null];
  const ekler = {
    'temiz sayfa': () => 0,
    'eğik kalem çizgisi': (u, v) => (Math.abs(u - 512 - (v - UST) * 0.1) < 1.6 ? 0.8 : 0),
    'kaşe halkası': (u, v) => (Math.abs(Math.hypot(u - 560, v - 180) - 55) < 2.5 ? 0.7 : 0),
    'kısa tire': (u, v) => (u >= 528 && u < 536 && (v - UST) % SATIR >= 14 && (v - UST) % SATIR < 16 && v > UST ? 1 : 0),
    'nokta lekeler': (u, v) => (Math.hypot((u - 520) % 14, (v - UST - 14) % SATIR) < 1.5 && u > 515 && u < 540 ? 1 : 0),
    'kenarı keskin gölge': (u, v) => (u + v * 0.4 > 580 ? 0.35 : 0)
  };
  for (const egim of [-0.08, -0.06, -0.03, 0.03, 0.06, 0.08]) assert.equal(oku(bos, { egim }).ek.length, 0, `tablo çizgisi, eğim ${egim}`);
  for (const [ad, ek] of Object.entries(ekler)) for (const egim of [0, 0.04]) assert.equal(oku(bos, { ek, egim }).ek.length, 0, `${ad} ${egim}`);
});

test('okunmuş MF hücresi ve MF sütunu olmayan belge değişmez; metni boş kalan MF kutusu okunamadı sayılır', () => {
  const { img, kutular } = sayfa([1, 2]);
  const hucre = (i, metin) => ({ metin, x: 526, y: UST + i * SATIR + 2, w: 14, h: 24, aci: 0, guven: 0.9 });
  const bul = (k) => ic().okunmamisMfBul(k, img).length;
  assert.equal(bul([...kutular, hucre(0, '1'), hucre(1, '2')]), 0);
  assert.equal(bul([...kutular, hucre(0, ''), hucre(1, '2')]), 1);
  assert.equal(bul(kutular.filter((k) => k.metin !== 'MF')), 0);
});

test('boş hücredeki el tiki rakam okunsa da "okunamadı" olur; basılı MF rakamı işaretlenmez', () => {
  // 1. satırda basılı 2, 2. satırda hücreye konmuş tik (rakamlardan büyük ve yukarı taşan)
  const tikY = UST + SATIR + 9;
  const tik = (u, v) => {
    const [x, y] = [u - 522, v - tikY];
    return (y >= -6 && y <= 11 && Math.abs(x - 6 - (11 - y) * 0.8) < 1.6) || (x >= 0 && x <= 6 && Math.abs(y - 4 - x * 1.1) < 1.8) ? 1 : 0;
  };
  for (const egim of [0, 0.05]) {
    const { img, kutular } = sayfa([2, null, null], { ek: tik, egim });
    const [c, s] = [Math.cos(egim), Math.sin(egim)];
    const hucre = (i, x, y, w, h, guven) => {
      const [u, v] = [x + w / 2, y + h / 2];
      return { metin: '2', x: u * c - v * s - w / 2, y: u * s + v * c - h / 2, w, h, aci: egim, guven };
    };
    const metinler = (basili, el) => {
      const k = [...kutular.map((x) => ({ ...x })), hucre(0, 524, UST + 2, 19, 25, basili), hucre(1, 517, UST + SATIR, 26, 28, el)];
      const eklenen = ic().okunmamisMfBul(k, img);
      assert.equal(eklenen.length, 0);
      const r = metindenFaturaCoz(BASLIK + kutuMetni(k), null);
      return [k.at(-2).metin, k.at(-1).metin, r.kalemler.map((x) => x.mf || null), r.kaynak.uyarilar.filter((u) => /mal fazlası kesin okunamadı/.test(u)).length];
    };
    assert.deepEqual(metinler(0.99, 0.61), ['2', '2?', [2, null, null], 1], `hizasız ve düşük güven, eğim ${egim}`);
    assert.deepEqual(metinler(0.55, 0.3), ['2', '2?', [2, null, null], 1], 'basılı rakam düşük güvenle de hizalıdır');
    kutular.find((k) => k.metin === 'MF').metin = 'ME';
    assert.deepEqual(metinler(0.99, 0.61).slice(0, 2), ['2', '2?'], 'MF başlığı "ME" okunsa da bakılır');
    kutular.find((k) => k.metin === 'ME').metin = 'MF';
    assert.deepEqual(metinler(0.99, 0.98), ['2', '2', [2, 2, null], 0], 'yüksek güvenle okunan hücreye dokunulmaz');
  }
});
