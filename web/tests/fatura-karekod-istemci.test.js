// Masaüstü yüklemede tarayıcıda çalışan karekod çözücünün saf çekirdeği (public/js/fatura-karekod.js).
// Sentetik e-Fatura karekodu mevcut ZXing kütüphanesiyle çizilir; gerçek fatura kullanılmaz.
const test = require('node:test');
const assert = require('node:assert/strict');

const Z = require('../public/mobil/vendor/zxing.min.js');
const K = require('../public/js/fatura-karekod.js');
const { qrCoz } = require('../server/faturaOku');

const QR = JSON.stringify({
  vkntckn: '1234567890', avkntckn: '9876543210', no: 'TST2026000000301', tarih: '2026-12-05',
  ettn: 'aaaaaaaa-1111-4222-8333-cccccccccccc', parabirimi: 'TRY', malhizmettoplam: '500,00',
  'kdvmatrah(10)': '500,00', 'hesaplanankdv(10)': '50,00', vergidahil: '550,00', odenecek: '550,00'
});

function karekodCiz(parlaklik, genislik, metin, modul, x0, y0, koyu) {
  const m = new Z.QRCodeWriter().encode(metin, Z.BarcodeFormat.QR_CODE, 0, 0, new Map());
  const n = m.getWidth();
  for (let y = 0; y < n * modul; y++) {
    for (let x = 0; x < n * modul; x++) if (m.get(Math.floor(x / modul), Math.floor(y / modul))) parlaklik[(y0 + y) * genislik + x0 + x] = koyu;
  }
}

test('istemci doğrulayıcısı sunucudaki qrCoz ile aynı kararı verir', () => {
  const ornekler = [
    QR, JSON.stringify({ ETTN: 'x' }), JSON.stringify({ 'VKN TCKN': '1' }), JSON.stringify({ ' No ': 'A1' }),
    JSON.stringify({ tarih: '2026-01-01' }), JSON.stringify({ no: '' }), '[1,2]', 'null', '42', 'https://ornek.test/a',
    '{bozuk', '', `  ${QR}  `
  ];
  for (const metin of ornekler) assert.equal(K.karekodGecerliMi(metin), qrCoz(metin) !== null, metin);
  assert.equal(K.karekodGecerliMi(null), false);
  assert.equal(K.karekodGecerliMi(JSON.stringify({ no: 'A', not: 'x'.repeat(4100) })), false, 'sunucunun kestiği uzunluk kabul edilmez');
});

test('deneme planı: bütün sayfa, küçültülmüş sayfa, büyütülen üst bölgeler, sonra kontrast', () => {
  const plan = K.denemePlani(1800, 2400);
  assert.deepEqual(plan[0], { ad: 'tam', bolge: { x: 0, y: 0, w: 1800, h: 2400 }, olcek: 1, kontrast: false });
  assert.equal(plan[1].ad, 'tam-kucuk');
  assert.equal(plan[1].olcek, 0.5);
  assert.equal(plan[2].ad, 'sag-ust');
  assert.deepEqual(plan[2].bolge, { x: 900, y: 0, w: 900, h: 1200 });
  const dar = plan.find((p) => p.ad === 'sag-ust-dar');
  assert.deepEqual(dar.bolge, { x: 1080, y: 0, w: 720, h: 720 });
  assert.ok(dar.olcek > 1.9, 'küçük bölge büyütülür');
  const ilkKontrast = plan.findIndex((p) => p.kontrast);
  assert.ok(ilkKontrast > 2 && plan.slice(ilkKontrast).every((p) => p.kontrast), 'kontrast denemeleri sonda');
  for (const p of plan) {
    assert.ok(p.bolge.x >= 0 && p.bolge.y >= 0 && p.bolge.x + p.bolge.w <= 1800 && p.bolge.y + p.bolge.h <= 2400, p.ad);
    assert.ok(p.bolge.w * p.bolge.h * p.olcek * p.olcek <= 4500001, `${p.ad} piksel sınırı`);
  }
  // Küçük görselde küçültme ve bölge denemesi yapılmaz; dev görselde ölçek piksel sınırına iner
  assert.deepEqual(K.denemePlani(150, 150).map((p) => p.ad), ['tam', 'tam']);
  const dev = K.denemePlani(3000, 4000)[0];
  assert.ok(dev.olcek < 1 && 3000 * 4000 * dev.olcek ** 2 <= 4500001);
});

test('örnekleme ve kontrast saf işlemleri', () => {
  const kare = new Uint8ClampedArray([0, 100, 200, 255]);
  const iki = K.ornekle(kare, 2, { x: 0, y: 0, w: 2, h: 2 }, 2);
  assert.equal(iki.genislik, 4);
  assert.equal(iki.yukseklik, 4);
  assert.equal(iki.veri[0], 0);
  assert.equal(iki.veri[15], 255);
  const kesit = K.ornekle(kare, 2, { x: 1, y: 1, w: 1, h: 1 }, 1);
  assert.deepEqual([...kesit.veri], [255]);
  assert.equal(K.ornekle(kare, 2, { x: 0, y: 0, w: 2, h: 2 }, 1).veri, kare, 'değişmeyen sayfa kopyalanmaz');
  const soluk = new Uint8ClampedArray(1000).fill(200);
  soluk.fill(170, 0, 100);
  const gerilmis = K.kontrastGer(soluk);
  assert.equal(gerilmis[0], 0);
  assert.equal(gerilmis[999], 255);
  const duz = new Uint8ClampedArray(100).fill(128);
  assert.equal(K.kontrastGer(duz), duz, 'düz görüntü değişmez');
  assert.deepEqual([...K.gri(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]), 2, 1)], [255, 0]);
});

test('net karekod bütün sayfada ilk denemede çözülür', () => {
  const W = 1800;
  const H = 2400;
  const sayfa = new Uint8ClampedArray(W * H).fill(235);
  karekodCiz(sayfa, W, QR, 2, 1450, 120, 40);
  const denemeler = [];
  assert.equal(K.parlakliktanOku(Z, sayfa, W, H, { denemeler }), QR);
  assert.deepEqual(denemeler.map((d) => d.ad), ['tam']);
  assert.deepEqual(qrCoz(QR).ettn, 'aaaaaaaa-1111-4222-8333-cccccccccccc');
});

test('soluk küçük karekod kontrastla bulunur; fatura olmayan karekod atlanır', () => {
  const W = 1800;
  const H = 2400;
  const sayfa = new Uint8ClampedArray(W * H).fill(200);
  karekodCiz(sayfa, W, 'https://ornek.test/kampanya', 8, 80, 80, 30);
  karekodCiz(sayfa, W, QR, 2, 1450, 120, 170);
  for (let i = 0; i < sayfa.length; i++) sayfa[i] += ((i * 7919) % 13) - 6;
  const denemeler = [];
  assert.equal(K.parlakliktanOku(Z, sayfa, W, H, { denemeler }), QR);
  const son = denemeler.at(-1);
  assert.equal(son.gecerli, true);
  assert.equal(son.kontrast, true);
  assert.ok(denemeler.filter((d) => !d.kontrast).length >= 8, 'kontrastsız bütün denemeler önce yapılır');
  assert.ok(denemeler.some((d) => d.metin === 'https://ornek.test/kampanya' && !d.gecerli), 'fatura olmayan karekod kabul edilmez');
});

test('kontrastı düşük küçük karekod yalnız büyütülen sağ üst bölgede okunur', () => {
  const W = 1800;
  const H = 2400;
  const sayfa = new Uint8ClampedArray(W * H).fill(200);
  karekodCiz(sayfa, W, QR, 2, 1450, 120, 170);
  for (let i = 0; i < sayfa.length; i++) sayfa[i] += ((i * 7919) % 13) - 6;
  const denemeler = [];
  assert.equal(K.parlakliktanOku(Z, sayfa, W, H, { denemeler }), QR);
  const son = denemeler.at(-1);
  assert.equal(son.kontrast, true);
  assert.ok(son.ad.startsWith('sag-ust') && son.olcek > 1, `${son.ad}@${son.olcek}`);
});

test('karekodsuz sayfa, süre sınırı ve kütüphane yokluğu null döner', () => {
  const W = 600;
  const H = 800;
  const sayfa = new Uint8ClampedArray(W * H).fill(235);
  const denemeler = [];
  assert.equal(K.parlakliktanOku(Z, sayfa, W, H, { denemeler }), null);
  assert.ok(denemeler.length >= 7);
  const yarim = [];
  let saat = 0;
  assert.equal(K.parlakliktanOku(Z, sayfa, W, H, { denemeler: yarim, sonTarih: 2, simdi: () => saat++ }), null);
  assert.ok(yarim.length <= 3, 'süre dolunca durur');
  assert.equal(K.parlakliktanOku(null, sayfa, W, H), null);
});
