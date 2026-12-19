const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');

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

// ---------- Paket 20: sentetik belge fotograflari ----------
// Belge (beyaz kagit, siyah yazi satirlari) koyu masa zemini uzerinde, istenen dortgene yerlestirilir.
function cozHomografi(kaynak, hedef) {
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = kaynak[i];
    const [u, v] = hedef[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  return b.map((v, i) => v / A[i][i]);
}

const BELGE_W = 210;
const BELGE_H = 297;
function belgePikseli(u, v) {
  // Kenar boslugu 14 birim; satirlar 9 birimde bir, 3 birim kalin, kelime araliklari
  if (u < 14 || v < 14 || u > BELGE_W - 14 || v > BELGE_H - 14) return 236;
  const satir = (v - 14) % 9;
  const kelime = Math.floor((u - 14) / 22) % 5 !== 4 && (u - 14) % 22 < 18;
  return satir < 3 && kelime ? 25 : 236;
}

function sahne({ w = 320, h = 240, koseler, zemin = 58, isik = null, parlama = null }) {
  // koseler: sol-ust, sag-ust, sag-alt, sol-alt (piksel); kareden tasabilir
  const H = cozHomografi(koseler, [[0, 0], [BELGE_W, 0], [BELGE_W, BELGE_H], [0, BELGE_H]]);
  return {
    genislik: w,
    yukseklik: h,
    veri: rgbaOlustur(w, h, (x, y) => {
      const xx = x + 0.5;
      const yy = y + 0.5;
      const d = H[6] * xx + H[7] * yy + 1;
      const u = (H[0] * xx + H[1] * yy + H[2]) / d;
      const v = (H[3] * xx + H[4] * yy + H[5]) / d;
      let g = zemin;
      if (u >= 0 && v >= 0 && u <= BELGE_W && v <= BELGE_H) {
        g = belgePikseli(u, v);
        if (isik) g = Math.round(g * isik(x, y));
        if (parlama && Math.hypot(x - parlama.x, y - parlama.y) < parlama.r) g = 255;
      }
      return [g, g, g, 255];
    })
  };
}

function bulanikla(goruntu, yaricap, gecis = 3) {
  const { genislik: w, yukseklik: h } = goruntu;
  let veri = Uint8ClampedArray.from(goruntu.veri);
  for (let t = 0; t < gecis; t++) {
    for (const yatay of [true, false]) {
      const yeni = new Uint8ClampedArray(veri.length);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          let toplam = 0;
          let adet = 0;
          for (let k = -yaricap; k <= yaricap; k++) {
            const xx = yatay ? x + k : x;
            const yy = yatay ? y : y + k;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            toplam += veri[(yy * w + xx) * 4];
            adet++;
          }
          const i = (y * w + x) * 4;
          yeni[i] = yeni[i + 1] = yeni[i + 2] = Math.round(toplam / adet);
          yeni[i + 3] = 255;
        }
      }
      veri = yeni;
    }
  }
  return { genislik: w, yukseklik: h, veri };
}

const DUZ = [[40, 12], [280, 12], [280, 228], [40, 228]];
const analiz = (api, g, kaynak = [2400, 1800]) => api.analiz(g, { kaynakGenislik: kaynak[0], kaynakYukseklik: kaynak[1] });

test('temiz, duz ve tam gorunen belge "okumaya hazir" olur; koseler olculur', () => {
  const api = yukle();
  const s = analiz(api, sahne({ koseler: DUZ }));
  assert.deepEqual(Array.from(s.uyarilar), [], JSON.stringify(s.olcumler));
  assert.equal(s.hazir, true);
  assert.deepEqual(Array.from(api.mesajlar(s)), ['Belge okumaya hazır.']);
  // Kose bulma hatasi: her kose icin kare genisliginin %2'sinden az
  for (let k = 0; k < 4; k++) {
    const [x, y] = s.belge.koseler[k];
    assert.ok(Math.abs(x * 319 - DUZ[k][0]) < 6.4 && Math.abs(y * 239 - DUZ[k][1]) < 6.4, `kose ${k}: ${x * 319},${y * 239}`);
  }
});

test('sentetik kose: kareden tasan sag alt kose adiyla bildirilir', () => {
  const api = yukle();
  const s = analiz(api, sahne({ koseler: [[60, 20], [300, 20], [360, 290], [60, 225]] }));
  assert.ok(s.uyarilar.includes('eksik-kose'), JSON.stringify(s));
  assert.deepEqual(Array.from(s.belge.eksikKoseler), ['sag-alt']);
  assert.ok(api.mesajlar(s).includes('Belgenin sağ alt köşesi görünmüyor.'));
  const iki = analiz(api, sahne({ koseler: [[-30, -20], [260, 15], [260, 225], [-30, 260]] }));
  assert.deepEqual(Array.from(iki.belge.eksikKoseler), ['sol-ust', 'sol-alt']);
  assert.ok(api.mesajlar(iki).includes('Belgenin sol üst ve sol alt köşeleri görünmüyor.'));
});

test('kenarlari kirpilmis tarama (kagit butun kareyi kaplar) kose uyarisi vermez', () => {
  const api = yukle();
  const s = analiz(api, sahne({ koseler: [[-6, -6], [326, -6], [326, 246], [-6, 246]] }));
  assert.equal(s.uyarilar.includes('eksik-kose'), false, JSON.stringify(s.uyarilar));
});

test('sentetik bulaniklik: keskin belge gecer, bulanik belge uyarilir ve olcum sirasi korunur', () => {
  const api = yukle();
  const keskin = sahne({ w: 400, h: 300, koseler: [[20, 10], [380, 10], [380, 290], [20, 290]] });
  const k0 = api.keskinlik(keskin);
  const k1 = api.keskinlik(bulanikla(keskin, 1));
  const k3 = api.keskinlik(bulanikla(keskin, 3));
  assert.ok(k0 > k1 && k1 > k3, `${k0} > ${k1} > ${k3}`);
  assert.equal(analiz(api, keskin).uyarilar.includes('bulanik'), false, `keskin ${k0}`);
  const bulanik = analiz(api, bulanikla(keskin, 3));
  assert.ok(bulanik.uyarilar.includes('bulanik'), `bulanik ${k3}`);
  assert.ok(api.mesajlar(bulanik).includes('Görüntü bulanık.'));
  // Bos sayfada kenar yok: bulaniklik hakkinda karar verilmez
  assert.equal(api.keskinlik({ genislik: 64, yukseklik: 64, veri: rgbaOlustur(64, 64, () => [240, 240, 240, 255]) }), null);
});

test('sentetik parlama: kagit ustundeki patlamis leke uyarilir, temiz kagit uyarilmaz', () => {
  const api = yukle();
  const s = analiz(api, sahne({ koseler: DUZ, parlama: { x: 170, y: 110, r: 26 } }));
  assert.ok(s.uyarilar.includes('parlama'), JSON.stringify(s.olcumler));
  assert.ok(api.mesajlar(s).includes('Işık yansıması algılandı.'));
  const temiz = analiz(api, sahne({ koseler: DUZ }));
  assert.equal(temiz.uyarilar.includes('parlama'), false);
  assert.equal(temiz.olcumler.parlama, 0);
});

test('golge, karanlik, uzak, egik ve acili belge ayri kodlarla olculur', () => {
  const api = yukle();
  const golge = analiz(api, sahne({ koseler: DUZ, isik: (x) => (x < 160 ? 0.5 : 1) }));
  assert.ok(golge.uyarilar.includes('golge'), JSON.stringify(golge.olcumler));

  const karanlik = analiz(api, sahne({ koseler: DUZ, zemin: 20, isik: () => 0.28 }));
  assert.ok(karanlik.uyarilar.includes('karanlik'), JSON.stringify(karanlik.olcumler));

  const uzak = analiz(api, sahne({ koseler: [[130, 80], [190, 80], [190, 160], [130, 160]] }));
  assert.ok(uzak.uyarilar.includes('uzak'), JSON.stringify(uzak.olcumler));
  assert.ok(api.mesajlar(uzak).includes('Faturayı biraz daha yaklaştırın.'));

  const r = (8 * Math.PI) / 180;
  const m = [160, 120];
  const don = ([x, y]) => [m[0] + (x - m[0]) * Math.cos(r) - (y - m[1]) * Math.sin(r), m[1] + (x - m[0]) * Math.sin(r) + (y - m[1]) * Math.cos(r)];
  const egik = analiz(api, sahne({ koseler: [[80, 30], [240, 30], [240, 210], [80, 210]].map(don) }));
  assert.ok(egik.uyarilar.includes('egik'), JSON.stringify(egik.olcumler));
  assert.ok(Math.abs(egik.olcumler.egim - 8) < 2, `egim ${egik.olcumler.egim}`);

  const acili = analiz(api, sahne({ koseler: [[100, 20], [220, 20], [290, 225], [30, 225]] }));
  assert.ok(acili.uyarilar.includes('perspektif'), JSON.stringify(acili.olcumler));
});

test('kenari gorunmeyen taramada metin satirlarinin egimi olculur', () => {
  const api = yukle();
  const r = (6 * Math.PI) / 180;
  const m = [160, 120];
  const don = ([x, y]) => [m[0] + (x - m[0]) * Math.cos(r) - (y - m[1]) * Math.sin(r), m[1] + (x - m[0]) * Math.sin(r) + (y - m[1]) * Math.cos(r)];
  const g = sahne({ koseler: [[-120, -160], [440, -160], [440, 400], [-120, 400]].map(don) });
  const egim = api.metinEgimi(g);
  assert.ok(Math.abs(egim - 6) <= 1, `egim ${egim}`);
  assert.ok(analiz(api, g).uyarilar.includes('egik'));
});

test('perspektif duzeltme: acili dortgen dikdortgene yayilir, kaynak baytlari degismez', () => {
  const api = yukle();
  const koseler = [[70, 30], [250, 20], [290, 225], [30, 215]];
  const g = sahne({ koseler });
  const ozet = crypto.createHash('sha256').update(g.veri).digest('hex');
  const oran = koseler.map(([x, y]) => [x / 320, y / 240]);
  const duz = api.perspektifDuzelt(g, oran, { genislik: BELGE_W, yukseklik: BELGE_H });
  assert.equal(crypto.createHash('sha256').update(g.veri).digest('hex'), ozet, 'kaynak degisti');
  assert.equal(duz.genislik, BELGE_W);
  assert.equal(duz.yukseklik, BELGE_H);
  let tutan = 0;
  let toplam = 0;
  for (let v = 2; v < BELGE_H - 2; v++) {
    for (let u = 2; u < BELGE_W - 2; u++) {
      toplam++;
      if (Math.abs(duz.veri[(v * BELGE_W + u) * 4] - belgePikseli(u + 0.5, v + 0.5)) < 60) tutan++;
    }
  }
  assert.ok(tutan / toplam > 0.85, `ortusme ${tutan / toplam}`);
  const sonra = analiz(api, duz, [2100, 2970]);
  assert.equal(sonra.uyarilar.includes('perspektif'), false);
  assert.equal(sonra.uyarilar.includes('egik'), false);
});

test('kose dogrulama: karisik, kendini kesen ya da cok kucuk dortgen reddedilir', () => {
  const api = yukle();
  const dizi = (k) => k.map((p) => Array.from(p));
  assert.deepEqual(dizi(api.koseleriDuzelt([[0, 0], [1, 0], [1, 1], [0, 1]])), [[0, 0], [1, 0], [1, 1], [0, 1]]);
  assert.deepEqual(dizi(api.koseleriDuzelt([[-0.2, 0], [1.4, 0], [1, 1], [0, 1]])), [[0, 0], [1, 0], [1, 1], [0, 1]]);
  assert.equal(api.koseleriDuzelt([[0, 0], [1, 1], [1, 0], [0, 1]]), null, 'kendini kesen');
  assert.equal(api.koseleriDuzelt([[0, 1], [1, 1], [1, 0], [0, 0]]), null, 'ters sira');
  assert.equal(api.koseleriDuzelt([[0.5, 0.5], [0.55, 0.5], [0.55, 0.55], [0.5, 0.55]]), null, 'cok kucuk');
  assert.equal(api.koseleriDuzelt([[0, 0], [1, 0], [1, 1]]), null);
  assert.equal(api.tumKareMi(api.TUM_KARE), true);
  assert.equal(api.tumKareMi([[0.1, 0], [1, 0], [1, 1], [0, 1]]), false);
  assert.throws(() => api.perspektifDuzelt({ genislik: 4, yukseklik: 4, veri: new Uint8ClampedArray(64) }, [[0, 0], [1, 1], [1, 0], [0, 1]]));
});

test('tam analiz girdi rgba verisini degistirmez; ornek boyutu verilince degerlendir yeni kodlari da dondurur', () => {
  const api = yukle();
  const g = sahne({ koseler: [[60, 20], [300, 20], [360, 290], [60, 225]] });
  const kopya = Uint8ClampedArray.from(g.veri);
  const kodlar = api.degerlendir(2400, 1800, g.veri, { genislik: g.genislik, yukseklik: g.yukseklik });
  assert.ok(kodlar.includes('eksik-kose'));
  assert.deepEqual(g.veri, kopya);
});

// ---------- Karisik zeminde buruşuk fis: ince sizinti, tasma ve kenara degen uc ----------
// Koyu, gurultulu zemin uzerinde donuk dikdortgen fis; kagit uzerinde soluk gri yazi satirlari.
// cizgi: kagitten kare koselerine uzanan 1-2 piksellik parlak sizinti (kablo, masa kenari).
function fisSahne({ w = 256, h = 192, cx, cy, yw, yh, aci = 0, cizgi = null }) {
  const r = (aci * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return {
    genislik: w,
    yukseklik: h,
    veri: rgbaOlustur(w, h, (x, y) => {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const u = dx * c + dy * s; // kagit yerel koordinati
      const v = -dx * s + dy * c;
      let g = 36 + ((x * 7 + y * 13 + ((x * y) % 5) * 3) % 17); // belirgin ama yapisal olmayan gurultu
      if (Math.abs(u) <= yw && Math.abs(v) <= yh) {
        g = Math.abs(u) < yw - 6 && Math.abs(v) < yh - 6 && Math.floor(v + yh) % 9 < 2 ? 165 : 226;
      } else if (cizgi) {
        // cizgiye uzaklik (parca): sizinti 1.5 piksel kalinlikta
        const [ax, ay, bx, by] = cizgi;
        const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)));
        if (Math.hypot(x - (ax + t * (bx - ax)), y - (ay + t * (by - ay))) < 0.8) g = 228;
      }
      return [g, g, g, 255];
    })
  };
}

test('fis: kagit karenin icinde, ince parlak sizinti kareye uzansa da eksik-kose verilmez', () => {
  const api = yukle();
  // ~%40 genislik, ~%85 yukseklik, hafif donuk; sag ust kagit ucundan kare kosesine 1-2 px cizgi
  const g = fisSahne({ cx: 128, cy: 96, yw: 51, yh: 82, aci: 3, cizgi: [160, 20, 255, 0] });
  const s = analiz(api, g);
  assert.equal(s.uyarilar.includes('eksik-kose'), false, JSON.stringify(s));
  assert.deepEqual(Array.from(s.belge.eksikKoseler), []);
  assert.equal(s.belge.tamKare, false);
  // Sizinti olmadan da ayni sonuc; kose kare icinde
  const [x, y] = s.belge.koseler[1];
  assert.ok(x < 0.9 && y > 0.03, `sag-ust ${x},${y}`);
});

test('fis: kagit karenin ust sagindan belirgin tasarsa sag-ust eksik kose bildirilir', () => {
  const api = yukle();
  const g = fisSahne({ cx: 160, cy: 80, yw: 85, yh: 95, aci: -8, cizgi: [160, 20, 255, 0] });
  const s = analiz(api, g);
  assert.ok(s.uyarilar.includes('eksik-kose'), JSON.stringify(s));
  assert.ok(Array.from(s.belge.eksikKoseler).includes('sag-ust'), JSON.stringify(s.belge));
});

test('fis: kagit ucu kareye yalniz 1 piksel degerse eksik-kose verilmez', () => {
  const api = yukle();
  // Sag ust kose ucu x = 255 civarinda (son sutun), kagidin geri kalani iceride
  const yw = 50;
  const yh = 80;
  const aci = 12;
  const r = (aci * Math.PI) / 180;
  const cx = 255.6 - (yw * Math.cos(r) + yh * Math.sin(r));
  const g = fisSahne({ cx, cy: 100, yw, yh, aci });
  const s = analiz(api, g);
  assert.equal(s.uyarilar.includes('eksik-kose'), false, JSON.stringify(s));
});
