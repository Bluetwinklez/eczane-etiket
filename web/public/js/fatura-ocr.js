// Tarayicida cevrimdisi yerel fatura OCR yardimcisi.
// Motor: PP-OCRv5 mobile (metin bulma + Latin okuma, onnxruntime-web WASM) ayrı bir işçide (fatura-ocr-isci.js) çalışır.
// PP-OCRv5 yüklenemezse (eski tarayıcı, WASM SIMD yok, dosya eksik) eski motor Tesseract.js (Türkçe) kullanılır.
// Ortak API: window.FaturaOCR.oku(sayfalar, ilerleme) -> metin; okuAyrintili(...) -> { metin, konumlar, motor }
(function () {
  const MOTOR = 'tesseract.js-tur';
  const PADDLE_MOTOR = 'pp-ocrv5-mobile-latin';
  const PADDLE_ISCI = '/js/fatura-ocr-isci.js';
  const PADDLE_TABAN = '/ocr/paddle/';
  const PADDLE_YUKLEME_MS = 120000;
  // Tarayicida Tesseract.js kutuphanesini bir kez yukler; hata halinde yeniden denemeye izin verir.
  let ocrYukleniyor = null;
  const ocrYukle = () => {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!ocrYukleniyor) {
      ocrYukleniyor = new Promise((tamam, hata) => {
        const s = document.createElement('script');
        s.src = '/ocr/tesseract.min.js';
        s.onload = () => {
          if (window.Tesseract) return tamam(window.Tesseract);
          ocrYukleniyor = null;
          s.remove();
          hata(new Error('Yerel OCR modülü yüklenemedi.'));
        };
        s.onerror = () => {
          ocrYukleniyor = null;
          s.remove();
          hata(new Error('Yerel OCR modülü yüklenemedi.'));
        };
        document.head.appendChild(s);
      });
    }
    return ocrYukleniyor;
  };

  // ---------- Ön işleme (yalnız canvas; saf işlevler testte de çalışır) ----------
  // Kâğıt bölgesi: koyu zeminde açık renkli en büyük parça. Kenar ortancası zemin, Otsu eşiği kâğıt/zemin ayrımıdır.
  // İnce parlak sızıntılar (masa kenarı, kablo) kutuyu büyütmesin diye az dolu satır/sütunlar kırpılır.
  function otsuEsigi(hist, toplam) {
    let tum = 0;
    for (let i = 0; i < 256; i++) tum += i * hist[i];
    let arka = 0;
    let arkaAdet = 0;
    let enIyi = -1;
    let esik = 127;
    for (let t = 0; t < 256; t++) {
      arkaAdet += hist[t];
      if (!arkaAdet) continue;
      const on = toplam - arkaAdet;
      if (!on) break;
      arka += t * hist[t];
      const fark = arka / arkaAdet - (tum - arka) / on;
      const ara = arkaAdet * on * fark * fark;
      if (ara > enIyi) { enIyi = ara; esik = t; }
    }
    return esik;
  }

  function kagitBul(gri, w, h) {
    if (!gri || w < 16 || h < 16) return null;
    const hist = new Uint32Array(256);
    for (let i = 0; i < gri.length; i++) hist[gri[i]]++;
    const otsu = otsuEsigi(hist, gri.length);
    const kenar = [];
    for (let x = 0; x < w; x++) kenar.push(gri[x], gri[(h - 1) * w + x]);
    for (let y = 1; y < h - 1; y++) kenar.push(gri[y * w], gri[y * w + w - 1]);
    kenar.sort((a, b) => a - b);
    const zemin = kenar[kenar.length >> 1];
    // Açık sınıfın ortalaması kâğıt seviyesidir; zemin kâğıttan belirgin koyu değilse (tarama, beyaz masa) kırpılmaz
    let ustTop = 0;
    let ustAdet = 0;
    for (let i = otsu + 1; i < 256; i++) { ustTop += i * hist[i]; ustAdet += hist[i]; }
    if (!ustAdet) return null;
    const kagitSeviye = ustTop / ustAdet;
    if (zemin > kagitSeviye - 50) return null;
    const esik = Math.round((zemin + kagitSeviye) / 2);
    const n = w * h;
    const maske = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (gri[i] > esik) maske[i] = 1;
    // En büyük 4-komşu parça
    const etiket = new Int32Array(n);
    const yigin = new Int32Array(n);
    let enIyi = 0;
    let enIyiAdet = 0;
    let no = 0;
    for (let bas = 0; bas < n; bas++) {
      if (!maske[bas] || etiket[bas]) continue;
      no++;
      let ust = 0;
      yigin[ust++] = bas;
      etiket[bas] = no;
      let adet = 0;
      while (ust) {
        const j = yigin[--ust];
        adet++;
        const x = j % w;
        if (x > 0 && maske[j - 1] && !etiket[j - 1]) { etiket[j - 1] = no; yigin[ust++] = j - 1; }
        if (x < w - 1 && maske[j + 1] && !etiket[j + 1]) { etiket[j + 1] = no; yigin[ust++] = j + 1; }
        if (j >= w && maske[j - w] && !etiket[j - w]) { etiket[j - w] = no; yigin[ust++] = j - w; }
        if (j + w < n && maske[j + w] && !etiket[j + w]) { etiket[j + w] = no; yigin[ust++] = j + w; }
      }
      if (adet > enIyiAdet) { enIyiAdet = adet; enIyi = no; }
    }
    if (enIyiAdet < n * 0.04 || enIyiAdet > n * 0.92) return null;
    const satir = new Uint32Array(h);
    const sutun = new Uint32Array(w);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (etiket[y * w + x] === enIyi) { satir[y]++; sutun[x]++; }
      }
    }
    const aralik = (dizi) => {
      let enCok = 0;
      for (const v of dizi) if (v > enCok) enCok = v;
      const alt = enCok * 0.15;
      let a = 0;
      let b = dizi.length - 1;
      while (a < b && dizi[a] < alt) a++;
      while (b > a && dizi[b] < alt) b--;
      return [a, b];
    };
    const [y0, y1] = aralik(satir);
    const [x0, x1] = aralik(sutun);
    // Kenar payı: kâğıt kenarındaki yazı kesilmesin
    const px = Math.round((x1 - x0 + 1) * 0.02) + 1;
    const py = Math.round((y1 - y0 + 1) * 0.015) + 1;
    const x = Math.max(0, x0 - px);
    const y = Math.max(0, y0 - py);
    const kutu = { x, y, genislik: Math.min(w, x1 + px + 1) - x, yukseklik: Math.min(h, y1 + py + 1) - y };
    // Kâğıt maskesi: parçanın içindeki delikler (yazı) doldurulur, kenardaki zemin geçişi için 1 piksel aşındırılır.
    // Maske dışı (masa/zemin) OCR'a beyaz verilir; kâğıt kenarının koyu çizgisi harf sanılmaz.
    const dis = new Uint8Array(n);
    let ust = 0;
    const it = (j) => { if (!dis[j] && etiket[j] !== enIyi) { dis[j] = 1; yigin[ust++] = j; } };
    for (let xx = 0; xx < w; xx++) { it(xx); it((h - 1) * w + xx); }
    for (let yy = 0; yy < h; yy++) { it(yy * w); it(yy * w + w - 1); }
    while (ust) {
      const j = yigin[--ust];
      const xx = j % w;
      if (xx > 0) it(j - 1);
      if (xx < w - 1) it(j + 1);
      if (j >= w) it(j - w);
      if (j + w < n) it(j + w);
    }
    // İki kez aşındır: kâğıt kenarındaki gölgeli geçiş bandı da dışarıda kalsın
    let kagit = Uint8Array.from(dis, (v) => 1 - v);
    for (let tur = 0; tur < 2; tur++) {
      const yeni = new Uint8Array(n);
      for (let j = 0; j < n; j++) {
        const xx = j % w;
        if (kagit[j] && xx > 0 && xx < w - 1 && j >= w && j + w < n && kagit[j - 1] && kagit[j + 1] && kagit[j - w] && kagit[j + w]) yeni[j] = 1;
      }
      kagit = yeni;
    }
    kutu.maske = kagit;
    // Kırpma anlamlı küçülme getirmiyorsa bütün kare kullanılır
    return kutu.genislik * kutu.yukseklik > n * 0.9 ? null : kutu;
  }

  // Kâğıt maskesi dışındaki pikselleri beyaza çeker (gri: kırpılmış ve ölçeklenmiş görüntü)
  function maskeUygula(gri, w, h, { maske, mw, mh, kx, ky, olcek, k }) {
    for (let y = 0; y < h; y++) {
      const my = Math.min(mh - 1, Math.max(0, Math.floor((ky + y / olcek) * k)));
      for (let x = 0; x < w; x++) {
        const mx = Math.min(mw - 1, Math.max(0, Math.floor((kx + x / olcek) * k)));
        if (!maske[my * mw + mx]) gri[y * w + x] = 255;
      }
    }
    return gri;
  }

  // Aydınlatma düzeltme: piksel, kaba ölçekte bulanıklaştırılmış yerel zemine bölünür (gölge ve solgun termal baskı için);
  // sonra yüzdelikle gerilir ve orta tonlar koyulaştırılır. Kâğıt dışında kalan koyu zemin beyaza çekilir.
  function aydinlatmaDuzelt(gri, w, h) {
    // Piksel döngülerinde aynı matematik işlevlerini yeniden çözümleme.
    const { min, max, round, pow } = Math;
    const f = max(4, round(max(w, h) / 400));
    const kw = Math.ceil(w / f);
    const kh = Math.ceil(h / f);
    const kaba = new Float32Array(kw * kh);
    const sayac = new Uint32Array(kw * kh);
    for (let y = 0; y < h; y++) {
      const ky = ((y / f) | 0) * kw;
      for (let x = 0; x < w; x++) {
        const k = ky + ((x / f) | 0);
        kaba[k] += gri[y * w + x];
        sayac[k]++;
      }
    }
    for (let k = 0; k < kaba.length; k++) kaba[k] /= sayac[k] || 1;
    // Kutu bulanıklığı (yatay + dikey); yarıçap yazı satırından büyük olmalı
    const r = max(2, round(min(kw, kh) / 25));
    const bulanik = (kaynak, gen, yuk, yatay) => {
      const cikti = new Float32Array(kaynak.length);
      const dis = yatay ? yuk : gen;
      const ic = yatay ? gen : yuk;
      for (let a = 0; a < dis; a++) {
        let top = 0;
        let adet = 0;
        const idx = (b) => (yatay ? a * gen + b : b * gen + a);
        for (let b = 0; b < min(ic, r + 1); b++) { top += kaynak[idx(b)]; adet++; }
        for (let b = 0; b < ic; b++) {
          cikti[idx(b)] = top / adet;
          const ekle = b + r + 1;
          const cikar = b - r;
          if (ekle < ic) { top += kaynak[idx(ekle)]; adet++; }
          if (cikar >= 0) { top -= kaynak[idx(cikar)]; adet--; }
        }
      }
      return cikti;
    };
    const zemin = bulanik(bulanik(kaba, kw, kh, true), kw, kh, false);
    let kagitSeviye = 0;
    for (let k = 0; k < zemin.length; k++) if (zemin[k] > kagitSeviye) kagitSeviye = zemin[k];
    const oran = new Float32Array(w * h);
    const hist = new Uint32Array(201);
    for (let y = 0; y < h; y++) {
      const ky = ((y / f) | 0) * kw;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const z = zemin[ky + ((x / f) | 0)];
        let o;
        // Yerel zemin de piksel de koyuysa burası kâğıt değil masa/zemin: beyaz
        if (z < kagitSeviye * 0.55 && gri[i] < kagitSeviye * 0.55) o = 1;
        else o = min(2, gri[i] / max(8, z));
        oran[i] = o;
        hist[min(200, round(o * 100))]++;
      }
    }
    const yuzdelik = (p) => {
      const hedef = oran.length * p;
      let say = 0;
      for (let i = 0; i <= 200; i++) { say += hist[i]; if (say >= hedef) return i / 100; }
      return 2;
    };
    const ust = max(0.6, min(1, yuzdelik(0.5) * 0.97));
    const alt = min(ust - 0.2, yuzdelik(0.005));
    const cikti = new Uint8ClampedArray(w * h);
    for (let i = 0; i < cikti.length; i++) {
      const t = max(0, min(1, (oran[i] - alt) / (ust - alt)));
      cikti[i] = round(255 * pow(t, 1.6));
    }
    return cikti;
  }

  // Yazı satırlarının eğimi (derece): koyu piksellerin satır izdüşümü en sivri olduğu açı. Seyrek örnekle çalışır.
  function egimBul(gri, w, h, { enFazla = 6, adim = 0.5 } = {}) {
    const atla = Math.max(1, Math.round(Math.max(w, h) / 700));
    const noktalar = [];
    for (let y = 0; y < h; y += atla) {
      for (let x = 0; x < w; x += atla) if (gri[y * w + x] < 110) noktalar.push(x - w / 2, y - h / 2);
    }
    const adet = noktalar.length / 2;
    if (adet < 200 || adet > (w * h) / (atla * atla) * 0.4) return 0;
    const boy = Math.ceil(Math.hypot(w, h) / atla) + 4;
    const kutu = new Float64Array(boy);
    let enIyi = -1;
    let enIyiAci = 0;
    let sifir = 0;
    for (let a = -enFazla; a <= enFazla + 1e-9; a += adim) {
      const r = (a * Math.PI) / 180;
      const s = Math.sin(r);
      const c = Math.cos(r);
      kutu.fill(0);
      for (let i = 0; i < noktalar.length; i += 2) kutu[Math.round((noktalar[i + 1] * c - noktalar[i] * s) / atla + boy / 2)]++;
      let kare = 0;
      for (let i = 0; i < boy; i++) kare += kutu[i] * kutu[i];
      if (Math.abs(a) < 1e-9) sifir = kare;
      if (kare > enIyi * 1.0001) { enIyi = kare; enIyiAci = a; }
    }
    // Belirgin iyileşme yoksa döndürülmez (yanlış döndürme düz metni bozar)
    return enIyi > sifir * 1.1 ? enIyiAci : 0;
  }

  // Ölçek: kâğıt genişliği yaklaşık 2000 piksel olsun (termal fişte yazı boyu OCR için yeterli), toplam piksel sınırlı.
  const HEDEF_GENISLIK = 2000;
  const EN_COK_PIKSEL = 8e6;
  function olcekBul(gen, yuk) {
    let s = Math.min(3, Math.max(0.5, HEDEF_GENISLIK / Math.max(1, Math.min(gen, yuk * 1.5))));
    if (gen * yuk * s * s > EN_COK_PIKSEL) s = Math.sqrt(EN_COK_PIKSEL / (gen * yuk));
    return s;
  }

  function griyeCevir(veri, n) {
    const gri = new Uint8Array(n);
    for (let p = 0, q = 0; q < n; p += 4, q++) gri[q] = (77 * veri[p] + 150 * veri[p + 1] + 29 * veri[p + 2]) >> 8;
    return gri;
  }

  // Sayfayı OCR için hazırlar. Dönüş: { tuval, konumDonustur(bbox) -> eski koordinat düzlemi, genislik, yukseklik, olcum }
  // Konumlar eskisi gibi en çok 2200 piksele küçültülmüş özgün görsel düzleminde raporlanır (belge üstü kutular değişmez).
  async function ocrGoruntuHazirla(url) {
    const t0 = performance.now();
    const img = await new Promise((tamam, hata) => {
      const i = new Image();
      i.onload = () => tamam(i);
      i.onerror = () => hata(new Error('Fatura sayfası yüklenemedi'));
      i.src = url;
    });
    const W = img.naturalWidth || img.width;
    const H = img.naturalHeight || img.height;
    const tabanOran = Math.min(1, 2200 / Math.max(W, H, 1));
    const tabanW = Math.max(1, Math.round(W * tabanOran));
    const tabanH = Math.max(1, Math.round(H * tabanOran));
    // 1) Küçük örnekte kâğıt bölgesi
    const k = Math.min(1, 400 / Math.max(W, H, 1));
    const ornek = document.createElement('canvas');
    ornek.width = Math.max(1, Math.round(W * k));
    ornek.height = Math.max(1, Math.round(H * k));
    const og = ornek.getContext('2d', { willReadFrequently: true });
    og.drawImage(img, 0, 0, ornek.width, ornek.height);
    const kutu = kagitBul(griyeCevir(og.getImageData(0, 0, ornek.width, ornek.height).data, ornek.width * ornek.height), ornek.width, ornek.height);
    const kx = kutu ? kutu.x / k : 0;
    const ky = kutu ? kutu.y / k : 0;
    const kg = kutu ? Math.min(W - kx, kutu.genislik / k) : W;
    const kh = kutu ? Math.min(H - ky, kutu.yukseklik / k) : H;
    // 2) Kırp ve büyüt
    const s = olcekBul(kg, kh);
    const a = document.createElement('canvas');
    a.width = Math.max(1, Math.round(kg * s));
    a.height = Math.max(1, Math.round(kh * s));
    const ag = a.getContext('2d', { willReadFrequently: true });
    ag.imageSmoothingEnabled = true;
    ag.imageSmoothingQuality = 'high';
    ag.drawImage(img, kx, ky, kg, kh, 0, 0, a.width, a.height);
    // 3) Gri, aydınlatma düzeltme ve germe
    const imgData = ag.getImageData(0, 0, a.width, a.height);
    const d = imgData.data;
    let griA = griyeCevir(d, a.width * a.height);
    if (kutu) griA = maskeUygula(griA, a.width, a.height, { maske: kutu.maske, mw: ornek.width, mh: ornek.height, kx, ky, olcek: s, k });
    const duz = aydinlatmaDuzelt(griA, a.width, a.height);
    for (let p = 0, q = 0; q < duz.length; p += 4, q++) {
      d[p] = duz[q];
      d[p + 1] = duz[q];
      d[p + 2] = duz[q];
      d[p + 3] = 255;
    }
    ag.putImageData(imgData, 0, 0);
    // 4) Hafif eğim düzeltme (0,6°-6°)
    const aci = egimBul(duz, a.width, a.height);
    let tuval = a;
    let teta = 0;
    if (Math.abs(aci) >= 0.6) {
      teta = (-aci * Math.PI) / 180;
      const cos = Math.abs(Math.cos(teta));
      const sin = Math.abs(Math.sin(teta));
      const b = document.createElement('canvas');
      b.width = Math.ceil(a.width * cos + a.height * sin);
      b.height = Math.ceil(a.width * sin + a.height * cos);
      const bg = b.getContext('2d');
      bg.fillStyle = '#fff';
      bg.fillRect(0, 0, b.width, b.height);
      bg.translate(b.width / 2, b.height / 2);
      bg.rotate(teta);
      bg.drawImage(a, -a.width / 2, -a.height / 2);
      tuval = b;
    }
    const tw = tuval.width;
    const th = tuval.height;
    // Hazırlanan tuvaldeki kutuyu taban düzlemine çevirir (döndürme geri alınır, kırpma ve ölçek kaldırılır)
    const noktaCevir = (x, y) => {
      const dx = x - tw / 2;
      const dy = y - th / 2;
      const c = Math.cos(-teta);
      const si = Math.sin(-teta);
      const ax = dx * c - dy * si + a.width / 2;
      const ay = dx * si + dy * c + a.height / 2;
      return [(kx + ax / s) * tabanOran, (ky + ay / s) * tabanOran];
    };
    const konumDonustur = (k0) => {
      const p = [noktaCevir(k0.x0, k0.y0), noktaCevir(k0.x1, k0.y0), noktaCevir(k0.x1, k0.y1), noktaCevir(k0.x0, k0.y1)];
      const xs = p.map((q) => q[0]);
      const ys = p.map((q) => q[1]);
      return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
    };
    return {
      tuval, konumDonustur, genislik: tabanW, yukseklik: tabanH,
      olcum: { kirpildi: Boolean(kutu), olcek: Math.round(s * 100) / 100, egim: teta ? aci : 0, boyut: `${tw}x${th}`, hazirlikMs: Math.round(performance.now() - t0) }
    };
  }

  // Tesseract blok çıktısından satır konumları (hazırlanan sayfa pikselinde) ve motorun ölçtüğü satır güveni.
  // Konum yalnız alan kaynağını göstermek içindir; motor ölçmediyse güven boş kalır, uydurulmaz.
  function satirKonumlari(veri, donustur = (k) => k) {
    const satirlar = [];
    for (const blok of veri?.blocks || []) {
      for (const paragraf of blok?.paragraphs || []) {
        for (const satir of paragraf?.lines || []) {
          const metin = String(satir?.text || '').replace(/\s+/g, ' ').trim();
          const ham = satir?.bbox;
          if (!metin || !ham || ![ham.x0, ham.y0, ham.x1, ham.y1].every(Number.isFinite)) continue;
          const k = donustur(ham);
          if (![k.x0, k.y0, k.x1, k.y1].every(Number.isFinite)) continue;
          const guven = Number.isFinite(satir.confidence) ? Math.max(0, Math.min(100, Math.round(satir.confidence * 10) / 10)) : null;
          const yuvarla = (v) => Math.round(v * 10) / 10;
          satirlar.push({ metin: metin.slice(0, 500), x: yuvarla(k.x0), y: yuvarla(k.y0), genislik: yuvarla(k.x1 - k.x0), yukseklik: yuvarla(k.y1 - k.y0), guven });
          if (satirlar.length >= 2000) return satirlar;
        }
      }
    }
    return satirlar;
  }

  const ZAYIF_METIN = 80;
  const anlamliKarakter = (m) => (String(m || '').match(/[0-9A-Za-zÇĞİÖŞÜçğıöşü]/g) || []).length;
  async function oku1(worker, tuval, psm) {
    if (typeof worker.setParameters === 'function') {
      await worker.setParameters({ tessedit_pageseg_mode: psm, preserve_interword_spaces: '1', user_defined_dpi: '300' });
    }
    return worker.recognize(tuval, {}, { text: true, blocks: true });
  }

  // Yedek motor: Tesseract.js (Türkçe). Yalnız PP-OCRv5 yüklenemediğinde kullanılır.
  async function tesseractOku(liste, bildir) {
    let worker = null;
    try {
      const T = await ocrYukle();
      worker = await T.createWorker('tur', 1, {
        workerPath: '/ocr/worker.min.js',
        // Worker yanıtı kendi CSP'siyle yüklenir ve WASM izni yalnız orada geçerlidir.
        workerBlobURL: false,
        corePath: '/ocr/cekirdek',
        langPath: '/ocr/dil',
        logger: (m) => {
          if (m && m.status === 'recognizing text') {
            bildir(`Yerel OCR metni okuyor… %${Math.round((m.progress || 0) * 100)}`);
          }
        }
      });
      const parcalar = [];
      const konumlar = [];
      const olcumler = [];
      const bas = performance.now();
      for (let i = 0; i < liste.length; i++) {
        bildir(`Sayfa ${i + 1} / ${liste.length} hazırlanıyor ve okunuyor…`);
        const hazir = await ocrGoruntuHazirla(liste[i]);
        const t0 = performance.now();
        // Fiş/fatura tek sütunlu tablo: önce PSM 6 (tek düzgün blok); metin zayıfsa PSM 4 (değişken boylu tek sütun)
        let sonuc = await oku1(worker, hazir.tuval, '6');
        let psm = '6';
        if (anlamliKarakter(sonuc?.data?.text) < ZAYIF_METIN) {
          const ikinci = await oku1(worker, hazir.tuval, '4');
          if (anlamliKarakter(ikinci?.data?.text) > anlamliKarakter(sonuc?.data?.text)) [sonuc, psm] = [ikinci, '4'];
        }
        const metin = sonuc?.data?.text?.trim();
        if (metin) parcalar.push(`--- SAYFA ${i + 1} ---\n${metin}`);
        const satirlar = satirKonumlari(sonuc?.data, hazir.konumDonustur);
        if (satirlar.length) konumlar.push({ sayfa: i + 1, genislik: hazir.genislik, yukseklik: hazir.yukseklik, satirlar });
        olcumler.push({ sayfa: i + 1, ...hazir.olcum, psm, okumaMs: Math.round(performance.now() - t0) });
      }
      const sureMs = Math.round(performance.now() - bas);
      if (typeof console !== 'undefined' && console.info) console.info('Yerel OCR süresi', sureMs, 'ms', olcumler);
      return { metin: parcalar.join('\n'), konumlar, motor: MOTOR, sureMs, olcumler };
    } catch (hata) {
      if (hata instanceof Error) throw hata;
      throw new Error(typeof hata === 'string' && hata ? hata : 'Yerel OCR tamamlanamadı.', { cause: hata });
    } finally {
      if (worker && typeof worker.terminate === 'function') await worker.terminate().catch(() => {});
    }
  }


  // ---------- PP-OCRv5 (işçide) ----------
  // Sayfa görseli ana iş parçacığında çözülür (tarayıcı JPEG/PNG çözer, EXIF yönünü uygular), RGBA olarak işçiye aktarılır.
  const PADDLE_EN_COK_PIKSEL = 12e6;
  function paddleOlcek(gen, yuk) {
    return Math.min(1, Math.sqrt(PADDLE_EN_COK_PIKSEL / Math.max(1, gen * yuk)));
  }

  async function gorselYukle(url) {
    return new Promise((tamam, hata) => {
      const i = new Image();
      i.onload = () => tamam(i);
      i.onerror = () => hata(new Error('Fatura sayfası yüklenemedi'));
      i.src = url;
    });
  }

  // İşçi satırlarını (işlenen görüntü pikseli) taban düzlemine (en çok 2200 piksel, Tesseract yoluyla aynı) çevirir.
  function paddleSatirlari(satirlar, carpan) {
    const yuvarla = (v) => Math.round(v * 10) / 10;
    const cikti = [];
    for (const s of satirlar || []) {
      const metin = String(s?.metin || '').replace(/\s+/g, ' ').trim();
      if (!metin || ![s.x, s.y, s.genislik, s.yukseklik].every(Number.isFinite)) continue;
      const guven = Number.isFinite(s.guven) ? Math.max(0, Math.min(100, Math.round(s.guven * 10) / 10)) : null;
      cikti.push({ metin: metin.slice(0, 500), x: yuvarla(Math.max(0, s.x) * carpan), y: yuvarla(Math.max(0, s.y) * carpan), genislik: yuvarla(s.genislik * carpan), yukseklik: yuvarla(s.yukseklik * carpan), guven });
      if (cikti.length >= 2000) break;
    }
    return cikti;
  }

  // İşçiyi başlatır ve modelleri yükler. Hata: PP-OCRv5 kullanılamaz (yedek motora geçilir).
  function paddleBaslat() {
    return new Promise((tamam, hata) => {
      let isci;
      try {
        if (typeof Worker !== 'function' || typeof WebAssembly !== 'object') throw new Error('Tarayıcı işçi/WASM desteklemiyor');
        const mobilIsci = window.location?.pathname.startsWith('/mobil/') && window.navigator?.serviceWorker?.controller;
        isci = new Worker(mobilIsci ? '/mobil/ocr-isci.js' : PADDLE_ISCI, { type: 'module', name: 'fatura-ocr' });
      } catch (e) {
        hata(e);
        return;
      }
      let bitti = false;
      const bekleyen = new Map();
      let sira = 0;
      const kapat = () => {
        isci.terminate();
        for (const b of bekleyen.values()) b.hata(new Error('Yerel OCR durduruldu.'));
        bekleyen.clear();
      };
      const sure = setTimeout(() => son(new Error('PP-OCRv5 zamanında yüklenemedi')), PADDLE_YUKLEME_MS);
      function son(e) {
        if (bitti) return;
        bitti = true;
        clearTimeout(sure);
        if (e) {
          kapat();
          hata(e);
          return;
        }
        tamam({
          oku(img, ilerleme) {
            const id = ++sira;
            return new Promise((t, h) => {
              bekleyen.set(id, { tamam: t, hata: h, ilerleme });
              isci.postMessage({ tur: 'oku', id, genislik: img.width, yukseklik: img.height, veri: img.data.buffer }, [img.data.buffer]);
            });
          },
          kapat
        });
      }
      isci.addEventListener('error', (olay) => {
        if (olay && typeof olay.preventDefault === 'function') olay.preventDefault();
        const e = new Error('Yerel OCR işçisi çalışmadı' + (olay?.message ? `: ${olay.message}` : ''));
        if (!bitti) son(e);
        else {
          for (const b of bekleyen.values()) b.hata(e);
          bekleyen.clear();
        }
      });
      isci.addEventListener('message', (olay) => {
        const m = olay.data || {};
        if (m.tur === 'hazir') return son(null);
        if (m.tur === 'hata' && m.id == null) return son(new Error(m.mesaj || 'PP-OCRv5 yüklenemedi'));
        const b = bekleyen.get(m.id);
        if (!b) return;
        if (m.tur === 'ilerleme') b.ilerleme?.(m.oran);
        else if (m.tur === 'sonuc') { bekleyen.delete(m.id); b.tamam(m); }
        else if (m.tur === 'hata') { bekleyen.delete(m.id); b.hata(new Error(m.mesaj || 'Yerel OCR sayfayı okuyamadı.')); }
      });
      isci.postMessage({ tur: 'yukle', taban: PADDLE_TABAN });
    });
  }

  async function paddleOku(motor, liste, bildir) {
    const parcalar = [];
    const konumlar = [];
    const olcumler = [];
    const bas = performance.now();
    for (let i = 0; i < liste.length; i++) {
      const etiket = liste.length > 1 ? `Sayfa ${i + 1} / ${liste.length}: ` : '';
      bildir(`${etiket}Yerel OCR metni okuyor…`);
      const t0 = performance.now();
      const img = await gorselYukle(liste[i]);
      const W = img.naturalWidth || img.width;
      const H = img.naturalHeight || img.height;
      const s = paddleOlcek(W, H);
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(W * s));
      c.height = Math.max(1, Math.round(H * s));
      const g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      g.imageSmoothingQuality = 'high';
      g.drawImage(img, 0, 0, c.width, c.height);
      const veri = g.getImageData(0, 0, c.width, c.height);
      c.width = 1;
      c.height = 1;
      const sonuc = await motor.oku(veri, (oran) => bildir(`${etiket}Yerel OCR metni okuyor… %${Math.round((oran || 0) * 100)}`));
      // Konumlar Tesseract yoluyla aynı düzlemde: özgün görsel en çok 2200 piksele küçültülmüş
      const tabanOran = Math.min(1, 2200 / Math.max(W, H, 1));
      const satirlar = paddleSatirlari(sonuc.satirlar, tabanOran / s);
      // Metin işçide (sayfaMetni) kurulur; sunucudaki okuma da aynı işlevi kullanır. Eski önbellekli işçide satırlardan.
      const metin = typeof sonuc.metin === 'string' ? sonuc.metin : satirlar.map((x) => x.metin).join('\n').trim();
      if (metin) parcalar.push(`--- SAYFA ${i + 1} ---\n${metin}`);
      if (satirlar.length) konumlar.push({ sayfa: i + 1, genislik: Math.max(1, Math.round(W * tabanOran)), yukseklik: Math.max(1, Math.round(H * tabanOran)), satirlar });
      olcumler.push({ sayfa: i + 1, boyut: `${veri.width}x${veri.height}`, ...(sonuc.olcum || {}), okumaMs: Math.round(performance.now() - t0) });
    }
    const sureMs = Math.round(performance.now() - bas);
    if (typeof console !== 'undefined' && console.info) console.info('Yerel OCR (PP-OCRv5) süresi', sureMs, 'ms', olcumler);
    return { metin: parcalar.join('\n'), konumlar, motor: PADDLE_MOTOR, sureMs, olcumler };
  }

  // Ayrıntılı okuma: { metin, konumlar: [{ sayfa, genislik, yukseklik, satirlar }], motor }. Belge cihazdan çıkmaz.
  async function okuAyrintili(sayfalar, ilerleme) {
    const liste = Array.isArray(sayfalar) ? sayfalar.filter(Boolean) : [];
    if (!liste.length) return { metin: '', konumlar: [], motor: PADDLE_MOTOR };
    const bildir = typeof ilerleme === 'function' ? ilerleme : () => {};
    bildir('Yerel OCR modülü hazırlanıyor…');
    let motor;
    try {
      motor = await paddleBaslat();
    } catch (e) {
      // Yalnız yükleme hatasında yedek motor; okuma hatası kullanıcıya gösterilir
      if (typeof console !== 'undefined' && console.warn) console.warn('PP-OCRv5 yüklenemedi, Tesseract kullanılıyor:', e && e.message);
      return tesseractOku(liste, bildir);
    }
    try {
      return await paddleOku(motor, liste, bildir);
    } finally {
      motor.kapat();
    }
  }

  async function oku(sayfalar, ilerleme) {
    return (await okuAyrintili(sayfalar, ilerleme)).metin;
  }

  // _ic: saf ön işleme işlevleri (birim testleri için)
  window.FaturaOCR = { oku, okuAyrintili, _ic: { kagitBul, aydinlatmaDuzelt, egimBul, olcekBul, griyeCevir, hazirla: ocrGoruntuHazirla, paddleOlcek, paddleSatirlari } };
})();
