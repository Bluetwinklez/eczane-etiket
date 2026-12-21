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

function karekodCiz(parlaklik, genislik, metin, modul, x0, y0, koyu, aci = 0) {
  const m = new Z.QRCodeWriter().encode(metin, Z.BarcodeFormat.QR_CODE, 0, 0, new Map());
  const n = m.getWidth();
  for (let y = 0; y < n * modul; y++) {
    for (let x = 0; x < n * modul; x++) {
      const mx = Math.floor(x / modul);
      const my = Math.floor(y / modul);
      const qx = aci === 90 ? my : aci === 180 ? n - 1 - mx : aci === 270 ? n - 1 - my : mx;
      const qy = aci === 90 ? n - 1 - mx : aci === 180 ? n - 1 - my : aci === 270 ? mx : my;
      if (m.get(qx, qy)) parlaklik[(y0 + y) * genislik + x0 + x] = koyu;
    }
  }
  return n * modul;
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

test('deneme planı (dik sayfa): bütün sayfa, küçültülmüş sayfa, bölgeler ve kontrast; dönüş yok', () => {
  const plan = K.denemePlani(1800, 2400);
  assert.deepEqual(plan[0], { ad: 'tam', bolge: { x: 0, y: 0, w: 1800, h: 2400 }, olcek: 1, kontrast: false, aci: 0 });
  assert.equal(plan[1].ad, 'tam-kucuk');
  assert.equal(plan[1].olcek, 0.5);
  assert.equal(plan[2].ad, 'sag-ust');
  assert.deepEqual(plan[2].bolge, { x: 900, y: 0, w: 900, h: 1200 });
  const dar = plan.find((p) => p.ad === 'sag-ust-dar');
  assert.deepEqual(dar.bolge, { x: 1080, y: 0, w: 720, h: 720 });
  assert.ok(dar.olcek > 1.9, 'küçük bölge büyütülür');
  const ilkKontrast = plan.findIndex((p) => p.kontrast);
  assert.ok(ilkKontrast > 2 && plan.filter((p) => p.aci === 0).slice(ilkKontrast).every((p) => p.kontrast), 'ilk geçişte kontrast sonda');
  assert.ok(plan.every((p) => p.aci === 0), 'dik sayfada döndürülmüş adım yok');
  assert.equal(plan.length, plan.filter((p) => p.aci === 0).length);
  for (const p of plan) {
    const [w, h] = [1800, 2400];
    assert.ok(p.bolge.x >= 0 && p.bolge.y >= 0 && p.bolge.x + p.bolge.w <= w && p.bolge.y + p.bolge.h <= h, p.ad);
    assert.ok(p.bolge.w * p.bolge.h * p.olcek * p.olcek <= 4500001, `${p.ad} piksel sınırı`);
  }
  // Küçük görselde küçültme ve bölge denemesi yapılmaz; dev görselde ölçek piksel sınırına iner
  assert.deepEqual(K.denemePlani(150, 150).map((p) => p.ad), ['tam', 'tam']);
  assert.ok(K.denemePlani(150, 150).every((p) => p.aci === 0), 'kare/küçük sayfa döndürülmez');
  const dev = K.denemePlani(3000, 4000)[0];
  assert.ok(dev.olcek < 1 && 3000 * 4000 * dev.olcek ** 2 <= 4500001);
});

for (const [W, H] of [[1800, 2400], [2400, 1800], [801, 1101], [1101, 801]]) {
  test(`deneme planı ${W}×${H}: dört köşe ve dört yarı her yönde kapsanır`, () => {
    const plan = K.denemePlani(W, H);
    const ilkBolge = plan.findIndex((p) => p.ad === 'sag-ust');
    assert.deepEqual(plan.slice(ilkBolge, ilkBolge + 5).map((p) => p.ad), ['sag-ust', 'ust-orta', 'sol-ust', 'sag-ust-dar', 'ust-yari']);
    const yatay = W > H;
    const acilar = yatay ? [0, 90, 180, 270] : [0];
    assert.deepEqual([...new Set(plan.map((p) => p.aci))].sort((a, b) => a - b), acilar, 'dik sayfada dönüş yok, yatayda dört açı');
    for (const aci of acilar) {
      const [w, h] = aci % 180 === 0 ? [W, H] : [H, W];
      for (const kontrast of [false, true]) {
        const adimlar = plan.filter((p) => p.aci === aci && p.kontrast === kontrast);
        for (const ad of ['sag-ust', 'sol-ust', 'sag-alt', 'sol-alt', 'ust-yari', 'alt-yari', 'sag-yari', 'sol-yari']) {
          assert.ok(adimlar.some((p) => p.ad === ad), `${ad}/${aci}/${kontrast}`);
        }
        for (const [x, y] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]]) {
          assert.ok(adimlar.some(({ bolge: b }) => b.w < w && b.h < h
            && x * w >= b.x && x * w < b.x + b.w && y * h >= b.y && y * h < b.y + b.h));
        }
      }
    }
    for (const p of plan) {
      const b = p.bolge;
      const [w, h] = p.aci % 180 === 0 ? [W, H] : [H, W];
      assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= w && b.y + b.h <= h);
      assert.ok(Math.round(b.w * p.olcek) * Math.round(b.h * p.olcek) <= 4500000);
    }
    if (W > H) {
      const ilkKontrast = plan.findIndex((p) => p.kontrast);
      for (const aci of [90, 180, 270]) assert.ok(plan.findIndex((p) => p.aci === aci) < ilkKontrast);
    }
  });
}

test('deneme planı (yatay sayfa): dört açı denenir ve dönüşler ilk geçişten önce başlar', () => {
  const plan = K.denemePlani(2400, 1800);
  assert.deepEqual([...new Set(plan.map((p) => p.aci))].sort((a, b) => a - b), [0, 90, 180, 270]);
  for (const aci of [90, 180, 270]) assert.ok(plan.some((p) => p.aci === aci && p.ad === 'tam'), `tam/${aci}`);
});

test('kayıpsız sayfa dönüşleri boyutları ve pikselleri korur', () => {
  const kaynak = { veri: new Uint8ClampedArray([1, 2, 3, 4, 5, 6]), genislik: 3, yukseklik: 2 };
  assert.equal(K.dondur(kaynak, 0), kaynak);
  for (const [aci, beklenen] of [[90, [4, 1, 5, 2, 6, 3]], [180, [6, 5, 4, 3, 2, 1]], [270, [3, 6, 2, 5, 1, 4]]]) {
    const donmus = K.dondur(kaynak, aci);
    assert.deepEqual([...donmus.veri], beklenen);
    assert.equal(donmus.genislik, aci === 180 ? 3 : 2);
    assert.equal(donmus.yukseklik, aci === 180 ? 2 : 3);
    assert.deepEqual(K.dondur(donmus, 360 - aci).veri, kaynak.veri);
  }
  assert.deepEqual([...kaynak.veri], [1, 2, 3, 4, 5, 6]);
});

for (const [W, H] of [[800, 1100], [1100, 800]]) {
  for (const [ad, sag, alt] of [['sol-ust', false, false], ['sag-ust', true, false], ['sol-alt', false, true], ['sag-alt', true, true]]) {
    for (const aci of [0, 90, 180, 270]) {
      test(`sentetik QR ${W}×${H} ${ad} ${aci}°: mevcut ZXing TRY_HARDER ile okunur`, () => {
        const sayfa = new Uint8ClampedArray(W * H).fill(235);
        const boy = new Z.QRCodeWriter().encode(QR, Z.BarcodeFormat.QR_CODE, 0, 0, new Map()).getWidth() * 2;
        karekodCiz(sayfa, W, QR, 2, sag ? W - boy - 20 : 20, alt ? H - boy - 20 : 20, 30, aci);
        const denemeler = [];
        assert.equal(K.parlakliktanOku(Z, sayfa, W, H, { denemeler }), QR);
        assert.equal(denemeler.at(-1).aci, 0, 'ZXing bu net örneğin yönünü kendisi çözer');
      });
    }
  }
}

for (const aci of [90, 180, 270]) {
  test(`ilk geçiş başarısızsa ${aci}° dönüş gerçekten çözücüye gider`, () => {
    const kaynak = { veri: new Uint8ClampedArray([0, 10, 30, 90, 200, 255]), genislik: 3, yukseklik: 2 };
    const hedef = K.dondur(kaynak, aci);
    let sifirlama = 0;
    const sahte = { ...Z, QRCodeReader: class {
      decode(bitmap, ipucu) {
        assert.equal(ipucu.get(Z.DecodeHintType.TRY_HARDER), true);
        if (bitmap.getWidth() === hedef.genislik && bitmap.getHeight() === hedef.yukseklik
          && Buffer.from(bitmap.binarizer.getLuminanceSource().getMatrix()).equals(Buffer.from(hedef.veri))) return { getText: () => QR };
        throw new Z.NotFoundException();
      }
      reset() { sifirlama++; }
    } };
    const denemeler = [];
    assert.equal(K.parlakliktanOku(sahte, kaynak.veri, 3, 2, { denemeler }), QR);
    assert.equal(denemeler.at(-1).aci, aci);
    assert.equal(sifirlama, denemeler.length);
  });
}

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

// Dönüş yalnız yatay sayfada denenir: 90/270 için dik kaynak dönünce yatay olur, 180 için kaynak zaten yataydır.
for (const aci of [90, 180, 270]) {
  test(`soluk küçük QR içeren yatay sayfa ${aci}° dönünce alt köşede bulunur`, () => {
    const [KW, KH] = aci === 180 ? [2400, 1800] : [1800, 2400];
    const kaynak = new Uint8ClampedArray(KW * KH).fill(200);
    karekodCiz(kaynak, KW, QR, 2, KW - 350, 120, 170);
    for (let i = 0; i < kaynak.length; i++) kaynak[i] += ((i * 7919) % 13) - 6;
    const { veri: sayfa, genislik: W, yukseklik: H } = K.dondur({ veri: kaynak, genislik: KW, yukseklik: KH }, aci);
    assert.ok(W > H, 'sayfa yatay');
    const denemeler = [];
    assert.equal(K.parlakliktanOku(Z, sayfa, W, H, { denemeler }), QR);
    const son = denemeler.at(-1);
    assert.equal(son.kontrast, true);
    assert.equal(son.aci, 360 - aci, 'sayfa dönüşü dar üst bölgeyi de alt köşeye taşır');
    assert.ok(son.ad.startsWith('sag-ust'));
    assert.ok(son.olcek > 1);
  });
}

test('dönüşler süre bütçesini yenilemez; işlem sırasında dolan süre çözücüyü başlatmaz', () => {
  let saat = 0;
  let cagri = 0;
  const sahte = { ...Z, QRCodeReader: class {
    decode() { cagri++; throw new Z.NotFoundException(); }
    reset() {}
  } };
  const sayfa = new Uint8ClampedArray(6).fill(235);
  const denemeler = [];
  assert.equal(K.parlakliktanOku(sahte, sayfa, 3, 2, { denemeler, sonTarih: 5, simdi: () => saat++ }), null);
  assert.deepEqual(denemeler.map((d) => d.aci), [0, 90, 180]);
  assert.equal(cagri, 3);
  cagri = 0;
  saat = 0;
  assert.equal(K.parlakliktanOku(sahte, sayfa, 3, 2, { sonTarih: 0, simdi: () => saat++ }), null);
  assert.equal(cagri, 0);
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
