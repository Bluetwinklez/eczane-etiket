// Eczam Mobil — raf sayımı kamerası: sürekli/tekli/manuel tarama ve bir karede birden çok kod.
// Tarayıcıda BarcodeDetector varsa (çoğu Android) karedeki bütün kodları tek seferde verir. Yoksa (iOS WebView,
// masaüstü) mevcut zxing kütüphanesiyle kare önce bütün hâlinde, sonra aday bölgeler, uyarlanır kontrast,
// dinamik çözünürlük, önceki kare takibi ve örtüşen döşemelerle (tercihen Web Worker içinde) çözülür.
// Kamera kareleri hiçbir zaman kaydedilmez ya da sunucuya gönderilmez.
// Not (Native iOS): WKWebView + ZXing yoğun/küçük/parlak DataMatrix'te yetersiz kalırsa gelecekte
// AVFoundation (AVCaptureMetadataOutput) + Vision (VNDetectBarcodesRequest, çoklu DataMatrix) +
// VisionKit (DataScannerViewController) Capacitor köprüsüyle eklenebilir; bu katman JS arayüzünü korur.
// Yeni paket gerekmez: getUserMedia, BarcodeDetector (varsa) ve public/mobil/vendor/zxing.min.js.
/* global module */
(function (kok, fabrika) {
  const api = fabrika(kok);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else kok.EczamRafTarayici = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (kok) {
  'use strict';
  const BICIMLER = ['DATA_MATRIX', 'EAN_13', 'EAN_8', 'CODE_128', 'QR_CODE'];
  const DETEKTOR_BICIMLERI = ['data_matrix', 'ean_13', 'ean_8', 'code_128', 'qr_code'];
  const EN_BUYUK_KENAR = 1280;
  const EN_KUCUK_KENAR = 640;
  const CERCEVE_OMRU_MS = 550;
  const ONBELLEK_OMRU_MS = 900;
  const UYARI_METINLERI = Object.freeze({
    dusuk_isik: { simge: '☀', metin: 'Işık düşük; feneri açın veya aydınlatın' },
    yansima: { simge: '✦', metin: 'Parlama algılandı; açıyı hafifçe değiştirin' },
    bulanik: { simge: '◎', metin: 'Görüntü bulanık; odaklamak için dokunun' },
    hizli_hareket: { simge: '⇄', metin: 'Çok hızlı hareket; telefonu yavaşlatın' },
    cok_kucuk: { simge: '⊕', metin: 'Kod çok küçük; kutuya biraz yaklaşın' }
  });

  // Sayım çekirdeği ve sunucu, yalnız metin alan eski istemcilerle aynı biçimi kullanır.
  function okumaMetni(metin, dataMatrix) {
    return dataMatrix && !/^\]d\d/i.test(metin) ? ']d2' + metin : metin;
  }

  // Kareyi örtüşen döşemelere böler (1 = bütün kare). Kenardaki kod iki döşemeye de girsin diye %20 örtüşme.
  function dosemeler(genislik, yukseklik, izgaralar = [1, 2, 3], ortusme = 0.2) {
    const liste = [];
    for (const n of izgaralar) {
      const w = Math.min(genislik, Math.round((genislik / n) * (1 + (n > 1 ? ortusme : 0))));
      const h = Math.min(yukseklik, Math.round((yukseklik / n) * (1 + (n > 1 ? ortusme : 0))));
      for (let sat = 0; sat < n; sat++) {
        for (let sut = 0; sut < n; sut++) {
          liste.push({
            x: n === 1 ? 0 : Math.round((sut * (genislik - w)) / (n - 1)),
            y: n === 1 ? 0 : Math.round((sat * (yukseklik - h)) / (n - 1)),
            w, h
          });
        }
      }
    }
    return liste;
  }

  // Kod adayı bölgeler: kare hücrelere bölünür, sık açık-koyu geçişi olan hücreler komşularıyla birleştirilir.
  // Her bileşen (bir kutunun karekodu) kenar payıyla ayrı çözülür; böylece bir karede birçok kod bulunur.
  function adayBolgeler(parlaklik, genislik, yukseklik, { hucre = 16, adim = 2, fark = 48, esik = 0.12, enFazla = 16 } = {}) {
    const gx = Math.floor(genislik / hucre);
    const gy = Math.floor(yukseklik / hucre);
    if (gx < 2 || gy < 2) return [];
    const aktif = new Uint8Array(gx * gy);
    for (let cy = 0; cy < gy; cy++) {
      for (let cx = 0; cx < gx; cx++) {
        let kenar = 0;
        let toplam = 0;
        const x1 = Math.min(genislik - adim, (cx + 1) * hucre);
        const y1 = Math.min(yukseklik - adim, (cy + 1) * hucre);
        for (let y = cy * hucre; y < y1; y += adim) {
          const sat = y * genislik;
          for (let x = cx * hucre; x < x1; x += adim) {
            const p = parlaklik[sat + x];
            toplam += 2;
            if (Math.abs(p - parlaklik[sat + x + adim]) > fark) kenar++;
            if (Math.abs(p - parlaklik[sat + adim * genislik + x]) > fark) kenar++;
          }
        }
        if (toplam && kenar / toplam >= esik) aktif[cy * gx + cx] = 1;
      }
    }
    const bolgeler = [];
    const yigin = [];
    for (let i = 0; i < aktif.length; i++) {
      if (aktif[i] !== 1) continue;
      let [minx, miny, maxx, maxy] = [gx, gy, -1, -1];
      let adet = 0;
      aktif[i] = 2;
      yigin.push(i);
      while (yigin.length) {
        const j = yigin.pop();
        const x = j % gx;
        const y = (j - x) / gx;
        adet++;
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
        if (y < miny) miny = y;
        if (y > maxy) maxy = y;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= gx || ny >= gy) continue;
            const k = ny * gx + nx;
            if (aktif[k] === 1) { aktif[k] = 2; yigin.push(k); }
          }
        }
      }
      const bw = maxx - minx + 1;
      const bh = maxy - miny + 1;
      // Karekod kareye yakın ve en az 2×2 hücredir; uzun ince yazı satırları ayıklanır
      if (adet < 4 || bw < 2 || bh < 2 || bw / bh > 3 || bh / bw > 3) continue;
      const pay = Math.max(hucre, Math.round(Math.max(bw, bh) * hucre * 0.25));
      const x = Math.max(0, minx * hucre - pay);
      const y = Math.max(0, miny * hucre - pay);
      bolgeler.push({ x, y, w: Math.min(genislik, (maxx + 1) * hucre + pay) - x, h: Math.min(yukseklik, (maxy + 1) * hucre + pay) - y, adet });
    }
    return bolgeler.sort((a, b) => b.adet - a.adet).slice(0, enFazla).map(({ x, y, w, h }) => ({ x, y, w, h }));
  }

  // RGBA piksel -> parlaklık (zxing RGBLuminanceSource Uint8ClampedArray'i doğrudan parlaklık kabul eder)
  // hedef verilirse aynı tampon yeniden kullanılır (kare başına bellek ayrımı azalır).
  function gri(rgba, genislik, yukseklik, hedef = null) {
    const n = genislik * yukseklik;
    const cikti = hedef && hedef.length === n ? hedef : new Uint8ClampedArray(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) cikti[i] = (rgba[j] + 2 * rgba[j + 1] + rgba[j + 2]) >> 2;
    return cikti;
  }

  // Uyarlanır kontrast: düşük kontrastlı/loş kare veya bölgede %2–%98 histogram germe uygular.
  function uyarlanirKontrast(parlaklik) {
    const hist = new Uint32Array(256);
    const n = parlaklik.length;
    for (let i = 0; i < n; i++) hist[parlaklik[i]]++;
    const kesim = Math.max(1, Math.floor(n * 0.02));
    let alt = 0;
    let birikim = 0;
    while (alt < 255 && (birikim += hist[alt]) < kesim) alt++;
    let ust = 255;
    birikim = 0;
    while (ust > alt && (birikim += hist[ust]) < kesim) ust--;
    const aralik = ust - alt;
    if (aralik < 8 || aralik > 235) return parlaklik;
    const olcek = 255 / aralik;
    const cikti = new Uint8ClampedArray(n);
    for (let i = 0; i < n; i++) {
      const v = parlaklik[i];
      cikti[i] = v <= alt ? 0 : v >= ust ? 255 : Math.round((v - alt) * olcek);
    }
    return cikti;
  }

  // Görüntü kalitesi (düşük ışık, yansıma, bulanıklık) ve hareket karşılaştırması için küçük 32×24 özet çıkarır.
  function kareKalitesiOlc(parlaklik, genislik, yukseklik) {
    if (!parlaklik || !genislik || !yukseklik) {
      return { parlaklikOrt: 0, parlakOran: 0, keskinlik: 0, uyari: null, ornek: new Uint8Array(0) };
    }
    const adim = Math.max(2, Math.floor(Math.min(genislik, yukseklik) / 96));
    let toplam = 0;
    let parlak = 0;
    let kenarToplam = 0;
    let sayac = 0;
    for (let y = 0; y < yukseklik - adim; y += adim) {
      const sat = y * genislik;
      const altSat = (y + adim) * genislik;
      for (let x = 0; x < genislik - adim; x += adim) {
        const p = parlaklik[sat + x];
        toplam += p;
        if (p >= 245) parlak++;
        kenarToplam += Math.abs(p - parlaklik[sat + x + adim]) + Math.abs(p - parlaklik[altSat + x]);
        sayac++;
      }
    }
    const parlaklikOrt = sayac ? toplam / sayac : 0;
    const parlakOran = sayac ? parlak / sayac : 0;
    const keskinlik = sayac ? kenarToplam / (sayac * 2) : 0;
    // 32×24 hareket özeti
    const ow = 32;
    const oh = 24;
    const ornek = new Uint8Array(ow * oh);
    for (let oy = 0; oy < oh; oy++) {
      const sy = Math.min(yukseklik - 1, Math.floor(((oy + 0.5) * yukseklik) / oh)) * genislik;
      for (let ox = 0; ox < ow; ox++) {
        const sx = Math.min(genislik - 1, Math.floor(((ox + 0.5) * genislik) / ow));
        ornek[oy * ow + ox] = parlaklik[sy + sx];
      }
    }
    let uyari = null;
    if (parlaklikOrt < 48) uyari = 'dusuk_isik';
    else if (parlakOran > 0.42 || parlaklikOrt > 238) uyari = 'yansima';
    else if (keskinlik < 6.5) uyari = 'bulanik';
    return { parlaklikOrt, parlakOran, keskinlik, uyari, ornek };
  }

  // İki ardışık kare özeti arasındaki hareket miktarı (0-255). > 26 hızlı hareket sayılır.
  function hareketOlc(onceki, simdiki) {
    if (!onceki || !simdiki || onceki.length !== simdiki.length || !onceki.length) return 0;
    let fark = 0;
    for (let i = 0; i < onceki.length; i++) fark += Math.abs(onceki[i] - simdiki[i]);
    return fark / onceki.length;
  }

  // Çözme süresine göre dinamik çözünürlük (pil ve akıcılık dengesi).
  function dinamikKenarHesapla(mevcutKenar, sureMs) {
    if (sureMs > 280) return Math.max(EN_KUCUK_KENAR, mevcutKenar - 160);
    if (sureMs < 95) return Math.min(EN_BUYUK_KENAR, mevcutKenar + 160);
    return mevcutKenar;
  }

  // Çözme süresi ve sahne durağanlığına göre uyarlanır kamera analiz aralığı (60 FPS arayüz ve CPU/pil koruması).
  function uyarlanirAralikHesapla(mevcutAralik, sureMs, { bulunanSayisi = 0, duragan = false, enKisa = 90, enUzun = 360 } = {}) {
    const temel = Number.isFinite(mevcutAralik) ? mevcutAralik : 140;
    if (sureMs > 220) return Math.min(enUzun, Math.round(Math.max(temel + 45, sureMs * 1.15)));
    if (duragan && bulunanSayisi === 0) return Math.min(enUzun, temel + 30);
    if (bulunanSayisi > 0 && sureMs < 90) return Math.max(enKisa, temel - 25);
    if (sureMs < 70 && temel > Math.max(120, enKisa)) return Math.max(120, enKisa, temel - 15);
    return Math.max(enKisa, Math.min(enUzun, temel));
  }

  function kameraAnalizAyari(hiz, uyarlanir, varsayilanAralik = 140) {
    if (uyarlanir && hiz === 'hizli') return { aralik: 100, enKisa: 80, enUzun: 320, uyarlanir };
    if (uyarlanir && hiz === 'tasarruf') return { aralik: 240, enKisa: 180, enUzun: 520, uyarlanir };
    return { aralik: varsayilanAralik, enKisa: 90, enUzun: 360, uyarlanir };
  }

  const kameraHazirMi = (iz, hazirlik) => iz?.readyState === 'live' && !iz.muted && hazirlik >= 2;

  // Bölge için 4×4 parlaklık imzası (aynı durağan bölgeyi tekrar analiz etmemek için).
  function bolgeImzasi(parlaklik, genislik, b) {
    const imza = new Uint8Array(16);
    for (let r = 0; r < 4; r++) {
      const y = b.y + Math.floor(((r + 0.5) * b.h) / 4);
      const sat = y * genislik;
      for (let c = 0; c < 4; c++) {
        const x = b.x + Math.floor(((c + 0.5) * b.w) / 4);
        imza[r * 4 + c] = parlaklik[sat + x] ?? 0;
      }
    }
    return imza;
  }

  function kutuOrtusmeOrani(a, b) {
    const x1 = Math.max(a.x, b.x);
    const y1 = Math.max(a.y, b.y);
    const x2 = Math.min(a.x + a.w, b.x + b.w);
    const y2 = Math.min(a.y + a.h, b.y + b.h);
    if (x2 <= x1 || y2 <= y1) return 0;
    const kesisim = (x2 - x1) * (y2 - y1);
    const birlesim = a.w * a.h + b.w * b.h - kesisim;
    return birlesim > 0 ? kesisim / birlesim : 0;
  }

  function bolgeDegismediMi(onceki, bolge, imza, simdi, omur = ONBELLEK_OMRU_MS) {
    if (!onceki || simdi - onceki.zaman > omur) return false;
    if (kutuOrtusmeOrani(onceki.bolge, bolge) < 0.6) return false;
    return hareketOlc(onceki.imza, imza) < 14;
  }

  // Çözülen kodun kareye göre çok küçük olup olmadığını kontrol eder.
  function kodCokKucukMu(noktalar, videoW, videoH) {
    if (!noktalar || noktalar.length < 2 || !videoW || !videoH) return false;
    const xs = noktalar.map((p) => p.x);
    const ys = noktalar.map((p) => p.y);
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    const enKucuk = Math.min(w, h);
    return enKucuk > 0 && (enKucuk < 34 || enKucuk < Math.min(videoW, videoH) * 0.045);
  }

  // Video doğal koordinatını kırpma (object-fit: cover/contain), ekran ölçeği ve yakınlaştırmayla görünüm koordinatına eşler.
  function ekranKoordinati(nokta, { videoW, videoH, gorunumW, gorunumH, fit = 'cover', yakinlastirma = 1 }) {
    if (!videoW || !videoH || !gorunumW || !gorunumH) return { x: 0, y: 0 };
    const temel = fit === 'contain'
      ? Math.min(gorunumW / videoW, gorunumH / videoH)
      : Math.max(gorunumW / videoW, gorunumH / videoH);
    const olcek = temel * (yakinlastirma || 1);
    const offsetX = (gorunumW - videoW * olcek) / 2;
    const offsetY = (gorunumH - videoH * olcek) / 2;
    return { x: nokta.x * olcek + offsetX, y: nokta.y * olcek + offsetY };
  }

  // Bütün kare için çok biçimli okuyucu (EAN-13 gibi düz barkodlar dahil), aday bölgeler için hızlı DataMatrix okuyucusu
  function okuyucuKur(Z) {
    const tam = new Z.MultiFormatReader();
    tam.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, BICIMLER.map((b) => Z.BarcodeFormat[b]).filter((b) => b !== undefined)]]));
    return { tam, dm: new Z.DataMatrixReader() };
  }

  // Bir parlaklık görüntüsünü çözer: önce bütün kare, sonra kod adayı bölgeler (gerekirse uyarlanır kontrast),
  // sonra (varsa) yedek döşemeler. Durağan bölgeler önceki kare önbelleğinden yeniden analiz edilmeden taşınır.
  // Her metin bir kez döner; noktalar bütün karenin koordinatındadır. Yalnız çözülen kodlar döner.
  function cokluCoz(Z, okuyucu, parlaklik, genislik, yukseklik, {
    butun = true, aday = true, ekBolgeler = [], mod = 'coklu',
    kontrastDene = true, onbellek = null, simdi = Date.now(), cokOlcekli = false
  } = {}) {
    const kaynak = new Z.RGBLuminanceSource(parlaklik, genislik, yukseklik);
    let gerilmis;
    let kontrastKaynak;
    const kontrastAl = () => {
      if (gerilmis === undefined) {
        gerilmis = uyarlanirKontrast(parlaklik);
        kontrastKaynak = gerilmis === parlaklik ? null : new Z.RGBLuminanceSource(gerilmis, genislik, yukseklik);
      }
      return kontrastKaynak;
    };
    const bulunan = new Map();
    const yeniOnbellek = [];
    const coz = (o, kyn, b) => {
      try {
        const tam = b.x === 0 && b.y === 0 && b.w === genislik && b.h === yukseklik;
        const parca = tam ? kyn : kyn.crop(b.x, b.y, b.w, b.h);
        const sonuc = o.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(parca)));
        const metin = sonuc.getText();
        const dataMatrix = sonuc.getBarcodeFormat() === Z.BarcodeFormat.DATA_MATRIX;
        const anahtar = okumaMetni(metin, dataMatrix);
        if (metin) {
          const noktalar = (sonuc.getResultPoints() || []).filter(Boolean).map((p) => ({ x: p.getX() + b.x, y: p.getY() + b.y }));
          if (!bulunan.has(anahtar)) bulunan.set(anahtar, { metin, dataMatrix, noktalar });
          return { metin, dataMatrix, noktalar };
        }
      } catch { /* Bu bölgede okunabilir kod yok. */ }
      finally {
        if (typeof o.reset === 'function') o.reset();
      }
      return null;
    };
    const dene = (o, b, { onbellekKullan = false } = {}) => {
      if (mod === 'tekli' && bulunan.size >= 1) return;
      if (onbellekKullan && Array.isArray(onbellek) && onbellek.length) {
        const imza = bolgeImzasi(parlaklik, genislik, b);
        const eslesen = onbellek.find((k) => bolgeDegismediMi(k, b, imza, simdi));
        if (eslesen) {
          const anahtar = okumaMetni(eslesen.sonuc.metin, eslesen.sonuc.dataMatrix);
          if (!bulunan.has(anahtar)) bulunan.set(anahtar, eslesen.sonuc);
          yeniOnbellek.push({ bolge: b, imza, zaman: simdi, sonuc: eslesen.sonuc });
          return;
        }
      }
      let r = coz(o, kaynak, b);
      if (!r && kontrastDene) {
        const kk = kontrastAl();
        if (kk) r = coz(o, kk, b);
      }
      if (r && onbellekKullan) {
        yeniOnbellek.push({ bolge: b, imza: bolgeImzasi(parlaklik, genislik, b), zaman: simdi, sonuc: r });
      }
    };
    if (butun) dene(okuyucu.tam, { x: 0, y: 0, w: genislik, h: yukseklik });
    const adaylar = aday && (mod !== 'tekli' || !bulunan.size) ? adayBolgeler(parlaklik, genislik, yukseklik) : [];
    if (aday && !adaylar.length && !bulunan.size && kontrastDene && kontrastAl()) {
      adaylar.push(...adayBolgeler(gerilmis, genislik, yukseklik));
    }
    for (const b of adaylar) dene(okuyucu.dm, b, { onbellekKullan: true });
    if (cokOlcekli && !adaylar.length && (mod !== 'tekli' || !bulunan.size)) {
      const mx = Math.round(genislik * 0.2);
      const my = Math.round(yukseklik * 0.2);
      dene(okuyucu.dm, { x: mx, y: my, w: Math.round(genislik * 0.6), h: Math.round(yukseklik * 0.6) });
    }
    for (const b of ekBolgeler) dene(okuyucu.dm, b);
    if (Array.isArray(onbellek)) {
      onbellek.length = 0;
      for (const k of yeniOnbellek) onbellek.push(k);
    }
    const liste = [...bulunan.values()];
    return mod === 'tekli' ? liste.slice(0, 1) : liste;
  }

  // ---------- Tarayıcı (yalnız tarayıcıda) ----------
  async function zxingHazirla() {
    const Z = kok.ZXing;
    if (Z && !Z._tembel) return Z;
    if (Z && typeof Z.yukle === 'function') await Z.yukle();
    else {
      await new Promise((tamam, hata) => {
        const s = kok.document.createElement('script');
        s.src = '/mobil/vendor/zxing.min.js';
        s.onload = tamam;
        s.onerror = () => hata(new Error('Barkod tarayıcı kütüphanesi yüklenemedi.'));
        kok.document.head.appendChild(s);
      });
    }
    if (!kok.ZXing || kok.ZXing._tembel) throw new Error('Barkod tarayıcı kütüphanesi yüklenemedi.');
    return kok.ZXing;
  }

  async function detektorKur() {
    const D = kok.BarcodeDetector;
    if (typeof D !== 'function') return null;
    try {
      const destek = typeof D.getSupportedFormats === 'function' ? await D.getSupportedFormats() : [];
      if (!destek.includes('data_matrix')) return null;
      return new D({ formats: DETEKTOR_BICIMLERI.filter((b) => destek.includes(b)) });
    } catch {
      return null;
    }
  }

  function workerKur(yol) {
    if (typeof kok.Worker !== 'function' || !yol) return null;
    try {
      const w = new kok.Worker(yol);
      let sira = 0;
      const bekleyen = new Map();
      let bozuldu = false;
      w.onmessage = (e) => {
        const { id, sonuclar, hata } = e.data || {};
        const p = bekleyen.get(id);
        if (!p) return;
        bekleyen.delete(id);
        if (hata) p.red(new Error(hata));
        else p.tamam(sonuclar || []);
      };
      w.onerror = () => {
        bozuldu = true;
        for (const p of bekleyen.values()) p.red(new Error('Worker hatası'));
        bekleyen.clear();
      };
      return {
        hazirMi: () => !bozuldu,
        coz(parlaklik, genislik, yukseklik, ekBolgeler, mod) {
          if (bozuldu) return Promise.reject(new Error('Worker kapalı'));
          const id = ++sira;
          const kopya = new Uint8ClampedArray(parlaklik);
          return new Promise((tamam, red) => {
            bekleyen.set(id, { tamam, red });
            w.postMessage({ id, parlaklik: kopya.buffer, genislik, yukseklik, ekBolgeler, mod }, [kopya.buffer]);
          });
        },
        kapat() {
          bozuldu = true;
          for (const p of bekleyen.values()) p.red(new Error('Worker kapatıldı'));
          bekleyen.clear();
          try { w.terminate(); } catch { /* Zaten kapalı olabilir. */ }
        }
      };
    } catch {
      return null;
    }
  }

  function hataSinifla(e) {
    const ad = (e && e.name) || '';
    if (ad === 'NotAllowedError' || ad === 'SecurityError' || ad === 'PermissionDeniedError') return 'izin';
    if (ad === 'NotFoundError' || ad === 'OverconstrainedError' || ad === 'DevicesNotFoundError') return 'yok';
    if (ad === 'NotReadableError' || ad === 'TrackStartError' || ad === 'AbortError') return 'mesgul';
    if (ad === 'GuvensizBaglanti') return 'guvensiz';
    return 'diger';
  }

  function koseliCerceveCiz(c, x, y, w, h, renk, simge, cizgi, yaziBoyutu) {
    const kose = Math.max(10, Math.min(24, Math.min(w, h) * 0.28));
    c.save();
    c.lineWidth = cizgi;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = renk;
    c.fillStyle = renk + '1e';
    c.fillRect(x, y, w, h);
    c.beginPath();
    // Sol üst
    c.moveTo(x, y + kose); c.lineTo(x, y); c.lineTo(x + kose, y);
    // Sağ üst
    c.moveTo(x + w - kose, y); c.lineTo(x + w, y); c.lineTo(x + w, y + kose);
    // Sağ alt
    c.moveTo(x + w, y + h - kose); c.lineTo(x + w, y + h); c.lineTo(x + w - kose, y + h);
    // Sol alt
    c.moveTo(x + kose, y + h); c.lineTo(x, y + h); c.lineTo(x, y + h - kose);
    c.stroke();

    // Sağ üst durum rozeti (yalnız renkle değil, simge + koyu kontrastlı halka)
    const r = Math.max(12, Math.round(yaziBoyutu * 0.62));
    const rx = Math.min(c.canvas.width - r - 2, x + w);
    const ry = Math.max(r + 2, y);
    c.beginPath();
    c.arc(rx, ry, r, 0, Math.PI * 2);
    c.fillStyle = renk;
    c.fill();
    c.lineWidth = Math.max(2, Math.round(cizgi * 0.6));
    c.strokeStyle = '#0b1320';
    c.stroke();
    c.font = `800 ${Math.round(r * 1.15)}px sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = '#0b1320';
    c.fillText(simge, rx, ry + 1);
    c.restore();
  }

  // kapsayici: video ve katmanın çizileceği eleman. okundu(liste) her karede bulunan kodlarla çağrılır ve
  // Her kodun durumundan çerçevenin rengi ve simgesi seçilir.
  async function baslat(kapsayici, {
    okundu, durumlar, aralik = 140, mod: baslangicMod = 'coklu',
    uyari = null, workerYolu = '/mobil/raf-sayim-worker.js',
    analizHizi = 'otomatik', uyarlanirAnaliz = true, yuksekKontrast = false
  } = {}) {
    const acilisBas = Date.now();
    const md = kok.navigator && kok.navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function') {
      const e = new Error(kok.isSecureContext === false ? 'Kamera yalnız güvenli (https) bağlantıda açılır.' : 'Bu cihazda kamera kullanılamıyor.');
      e.name = kok.isSecureContext === false ? 'GuvensizBaglanti' : 'NotFoundError';
      throw e;
    }
    let akis;
    try {
      akis = await md.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false
      });
    } catch (e) {
      if (e && e.name === 'OverconstrainedError') {
        akis = await md.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      } else {
        throw e;
      }
    }
    let calisiyor = true;
    let duraklatildi = false;
    let taramaModu = ['coklu', 'tekli', 'manuel'].includes(baslangicMod) ? baslangicMod : 'coklu';
    let zaman = null;
    let fenerAcik = false;
    let isci = null;
    const iz = akis.getVideoTracks()[0];
    const feneriKapat = async () => {
      if (!fenerAcik || !iz) return;
      fenerAcik = false;
      try { await iz.applyConstraints({ advanced: [{ torch: false }] }); } catch { /* Kapanışta yok sayılır. */ }
    };
    const durdur = () => {
      calisiyor = false;
      clearTimeout(zaman);
      zaman = null;
      if (isci) { isci.kapat(); isci = null; }
      feneriKapat();
      akis.getTracks().forEach((t) => t.stop());
      kapsayici.querySelectorAll('video').forEach((v) => { v.srcObject = null; });
    };
    try {
      kapsayici.querySelectorAll('video, canvas.rs-katman').forEach((el) => el.remove());
      const video = kok.document.createElement('video');
      video.setAttribute('playsinline', '');
      video.muted = true;
      video.autoplay = true;
      video.srcObject = akis;
      const katman = kok.document.createElement('canvas');
      katman.className = 'rs-katman';
      katman.setAttribute('aria-hidden', 'true');
      kapsayici.prepend(video, katman);
      await video.play().catch(() => {});

      const yetenek = iz && typeof iz.getCapabilities === 'function' ? iz.getCapabilities() : {};
      const odakModlari = Array.isArray(yetenek.focusMode) ? yetenek.focusMode : [];
      if (odakModlari.includes('continuous')) iz.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});

      const detektor = await detektorKur();
      let Z = null;
      let okuyucu = null;
      if (!detektor) {
        isci = workerKur(workerYolu);
        Z = await zxingHazirla();
        if (!calisiyor) { durdur(); return null; }
        okuyucu = okuyucuKur(Z);
      }
      if (!calisiyor) { durdur(); return null; }

      const tuval = kok.document.createElement('canvas');
      const baglam = tuval.getContext('2d', { willReadFrequently: true });
      const doseme = { liste: null, sira: 0, boyut: '' };
      const kutular = new Map();
      const bolgeOnbellegi = [];
      let enBuyukKenar = EN_BUYUK_KENAR;
      const analiz = kameraAnalizAyari(analizHizi, uyarlanirAnaliz, aralik);
      let aktifAralik = analiz.aralik;
      const analizAraliginiAyarla = (sure, bulunanSayisi, duragan = false) => {
        if (!analiz.uyarlanir) return;
        aktifAralik = uyarlanirAralikHesapla(aktifAralik, sure, {
          bulunanSayisi, duragan, enKisa: analiz.enKisa, enUzun: analiz.enUzun
        });
      };
      let griTamponu = null;
      let oncekiOrnek = null;
      let sonUyari = null;
      let katmanTemiz = true;
      let cizimIstendi = false;
      const hazirZamani = Date.now();
      const olcum = {
        kameraAcilisMs: hazirZamani - acilisBas,
        ilkAlgilamaMs: null,
        kareSayisi: 0,
        toplamCozumMs: 0,
        sonCozumMs: 0
      };

      const uyariBildir = (kod) => {
        if (kod === sonUyari) return;
        sonUyari = kod;
        if (typeof uyari === 'function') uyari(kod ? { kod, ...UYARI_METINLERI[kod] } : null);
      };

      const cizSimdi = () => {
        cizimIstendi = false;
        if (!calisiyor) return;
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (!vw || !vh) return;
        if (!kutular.size && katmanTemiz) return;
        const rect = kapsayici.getBoundingClientRect ? kapsayici.getBoundingClientRect() : null;
        const dpr = Math.min(2, kok.devicePixelRatio || 1);
        const gorunumW = rect && rect.width > 0 ? Math.round(rect.width * dpr) : vw;
        const gorunumH = rect && rect.height > 0 ? Math.round(rect.height * dpr) : vh;
        if (katman.width !== gorunumW || katman.height !== gorunumH) {
          katman.width = gorunumW;
          katman.height = gorunumH;
        }
        const c = katman.getContext('2d');
        c.clearRect(0, 0, gorunumW, gorunumH);
        const simdi = Date.now();
        const cizgi = Math.max(3, Math.round(gorunumW / 210));
        const yaziBoyutu = Math.max(18, Math.round(gorunumW / 32));
        let cizilen = 0;
        for (const [metin, k] of kutular) {
          if (simdi - k.zaman > CERCEVE_OMRU_MS) {
            kutular.delete(metin);
            continue;
          }
          const eslenen = k.noktalar.map((p) => ekranKoordinati(p, { videoW: vw, videoH: vh, gorunumW, gorunumH, fit: 'cover' }));
          const xs = eslenen.map((p) => p.x);
          const ys = eslenen.map((p) => p.y);
          const en = Math.max(...xs) - Math.min(...xs);
          const boy = Math.max(...ys) - Math.min(...ys);
          const pay = Math.max(8, Math.max(en, boy) * 0.18);
          const x = Math.min(...xs) - pay;
          const y = Math.min(...ys) - pay;
          const w = Math.max(24, en + pay * 2);
          const h = Math.max(24, boy + pay * 2);
          if (yuksekKontrast) {
            c.save();
            c.shadowColor = '#000';
            c.shadowBlur = 5;
            koseliCerceveCiz(c, x, y, w, h, '#ffffff', k.durum.simge, cizgi + 2, yaziBoyutu);
            c.restore();
          } else {
            koseliCerceveCiz(c, x, y, w, h, k.durum.renk, k.durum.simge, cizgi, yaziBoyutu);
          }
          cizilen++;
        }
        katmanTemiz = cizilen === 0;
      };
      const ciz = () => {
        if (typeof kok.requestAnimationFrame === 'function') {
          if (cizimIstendi) return;
          cizimIstendi = true;
          kok.requestAnimationFrame(cizSimdi);
        } else {
          cizSimdi();
        }
      };

      async function kareyiCoz() {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (!vw || !vh) return [];
        const bas = Date.now();
        if (detektor) {
          const sonuc = await detektor.detect(video);
          const sureMs = Date.now() - bas;
          olcum.kareSayisi++;
          olcum.toplamCozumMs += sureMs;
          olcum.sonCozumMs = sureMs;
          const liste = sonuc.map((s) => ({
            metin: s.rawValue,
            dataMatrix: s.format === 'data_matrix',
            noktalar: (s.cornerPoints || []).map((p) => ({ x: p.x, y: p.y }))
          }));
          analizAraliginiAyarla(sureMs, liste.length);
          if (liste.some((b) => kodCokKucukMu(b.noktalar, vw, vh))) uyariBildir('cok_kucuk');
          else uyariBildir(null);
          return taramaModu === 'tekli' ? liste.slice(0, 1) : liste;
        }
        const olcek = Math.min(1, enBuyukKenar / Math.max(vw, vh));
        const w = Math.round(vw * olcek);
        const h = Math.round(vh * olcek);
        if (tuval.width !== w || tuval.height !== h) { tuval.width = w; tuval.height = h; }
        baglam.drawImage(video, 0, 0, w, h);
        const isciHazir = Boolean(isci && isci.hazirMi());
        if (!isciHazir && (!griTamponu || griTamponu.length !== w * h)) griTamponu = new Uint8ClampedArray(w * h);
        const parlaklik = gri(baglam.getImageData(0, 0, w, h).data, w, h, isciHazir ? null : griTamponu);
        const kalite = kareKalitesiOlc(parlaklik, w, h);
        const hareket = hareketOlc(oncekiOrnek, kalite.ornek);
        oncekiOrnek = kalite.ornek;
        if (hareket > 26) {
          // Kutu veya telefon hızla hareket etti: eski çerçeveleri hemen kaldır ve ağır çözümlemeyi atla
          kutular.clear();
          bolgeOnbellegi.length = 0;
          uyariBildir('hizli_hareket');
          return [];
        }
        if (doseme.boyut !== `${w}x${h}`) {
          doseme.liste = dosemeler(w, h, [2, 3]);
          doseme.boyut = `${w}x${h}`;
          doseme.sira = 0;
        }
        const ekBolgeler = taramaModu === 'tekli' ? [] : [doseme.liste[doseme.sira]];
        if (taramaModu !== 'tekli') doseme.sira = (doseme.sira + 1) % doseme.liste.length;

        let hamSonuclar;
        if (isciHazir) {
          try {
            hamSonuclar = await isci.coz(parlaklik, w, h, ekBolgeler, taramaModu);
          } catch {
            hamSonuclar = cokluCoz(Z, okuyucu, parlaklik, w, h, { ekBolgeler, mod: taramaModu, onbellek: bolgeOnbellegi, cokOlcekli: true });
          }
        } else {
          hamSonuclar = cokluCoz(Z, okuyucu, parlaklik, w, h, { ekBolgeler, mod: taramaModu, onbellek: bolgeOnbellegi, cokOlcekli: true });
        }
        const sureMs = Date.now() - bas;
        olcum.kareSayisi++;
        olcum.toplamCozumMs += sureMs;
        olcum.sonCozumMs = sureMs;
        if (analiz.uyarlanir) enBuyukKenar = dinamikKenarHesapla(enBuyukKenar, sureMs);
        analizAraliginiAyarla(sureMs, hamSonuclar.length, hareket < 3);
        const olcekli = hamSonuclar.map((s) => ({ ...s, noktalar: s.noktalar.map((p) => ({ x: p.x / olcek, y: p.y / olcek })) }));
        if (olcekli.some((b) => kodCokKucukMu(b.noktalar, vw, vh))) uyariBildir('cok_kucuk');
        else uyariBildir(olcekli.length ? null : kalite.uyari);
        return olcekli;
      }

      async function tekKareIsle() {
        if (!calisiyor || video.readyState < 2 || !kapsayici.isConnected) return [];
        const bulunan = await kareyiCoz();
        const simdi = Date.now();
        if (calisiyor && bulunan.length) {
          if (olcum.ilkAlgilamaMs === null) olcum.ilkAlgilamaMs = simdi - hazirZamani;
          const metinler = bulunan.map((b) => okumaMetni(b.metin, b.dataMatrix));
          const sonuclar = okundu(metinler) || [];
          const gorulenler = new Set(metinler);
          bulunan.forEach((b, i) => {
            const sonuc = sonuclar[i];
            const durum = typeof sonuc === 'object' && sonuc ? sonuc : durumlar?.[sonuc];
            if (durum && b.noktalar.length) kutular.set(metinler[i], { noktalar: b.noktalar, durum, zaman: simdi });
          });
          // Artık bu karede olmayan eski çerçeveleri hızla temizle
          for (const [m, k] of kutular) {
            if (!gorulenler.has(m) && simdi - k.zaman > 280) kutular.delete(m);
          }
        }
        ciz();
        return bulunan;
      }

      async function tur() {
        zaman = null;
        if (!calisiyor) return;
        if (!duraklatildi && taramaModu !== 'manuel' && video.readyState >= 2 && kapsayici.isConnected) {
          try {
            await tekKareIsle();
          } catch { /* Tek karelik çözme hatası taramayı durdurmaz. */ }
        } else if (calisiyor && kapsayici.isConnected) {
          ciz();
        }
        if (!kapsayici.isConnected) return durdur();
        if (calisiyor) zaman = setTimeout(tur, aktifAralik);
      }
      zaman = setTimeout(tur, 0);

      const zoomDestekli = Boolean(yetenek.zoom && Number.isFinite(yetenek.zoom.max) && yetenek.zoom.max > (yetenek.zoom.min || 1));
      let mevcutZoom = (iz && typeof iz.getSettings === 'function' && iz.getSettings().zoom) || (zoomDestekli ? yetenek.zoom.min : 1);
      const odakDestekli = odakModlari.includes('single-shot') || odakModlari.includes('continuous') || Boolean(yetenek.pointsOfInterest);

      return {
        motor: detektor ? 'barcode-detector' : 'zxing',
        saglik: () => calisiyor && kameraHazirMi(iz, video.readyState),
        olcumler: () => ({
          kameraAcilisMs: olcum.kameraAcilisMs,
          ilkAlgilamaMs: olcum.ilkAlgilamaMs,
          kareSayisi: olcum.kareSayisi,
          sonCozumMs: olcum.sonCozumMs,
          ortalamaCozumMs: olcum.kareSayisi ? Number((olcum.toplamCozumMs / olcum.kareSayisi).toFixed(2)) : 0,
          aktifAralikMs: aktifAralik,
          enBuyukKenar
        }),
        dur: durdur,
        duraklat() { duraklatildi = true; kutular.clear(); ciz(); },
        devam() { duraklatildi = false; },
        modAyarla(yeniMod) {
          if (['coklu', 'tekli', 'manuel'].includes(yeniMod)) taramaModu = yeniMod;
          return taramaModu;
        },
        mod: () => taramaModu,
        simdiTara: () => (duraklatildi ? Promise.resolve([]) : tekKareIsle()),
        fener: yetenek.torch ? async () => {
          await iz.applyConstraints({ advanced: [{ torch: !fenerAcik }] });
          fenerAcik = !fenerAcik;
          return fenerAcik;
        } : null,
        fenerKapat: feneriKapat,
        yakinlastirma: zoomDestekli ? {
          min: yetenek.zoom.min || 1,
          max: yetenek.zoom.max,
          step: yetenek.zoom.step || 0.1,
          mevcut: () => mevcutZoom,
          async ayarla(deger) {
            const clamped = Math.max(yetenek.zoom.min || 1, Math.min(yetenek.zoom.max, Number(deger) || 1));
            await iz.applyConstraints({ advanced: [{ zoom: clamped }] });
            mevcutZoom = clamped;
            return mevcutZoom;
          }
        } : null,
        // Tek seferlik / dokunulan noktaya odak (yalnız destekleniyorsa), sonra sürekli odağa döner
        odakla: odakDestekli ? async (nx, ny) => {
          const mod = odakModlari.includes('single-shot') ? 'single-shot' : 'continuous';
          const kisit = {};
          if (odakModlari.length) kisit.focusMode = mod;
          if (yetenek.pointsOfInterest && Number.isFinite(nx) && Number.isFinite(ny)) {
            kisit.pointsOfInterest = [{ x: Math.max(0, Math.min(1, nx)), y: Math.max(0, Math.min(1, ny)) }];
          }
          await iz.applyConstraints({ advanced: [kisit] });
          if (mod !== 'continuous' && odakModlari.includes('continuous')) {
            setTimeout(() => iz.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {}), 1500);
          }
        } : null
      };
    } catch (e) {
      durdur();
      throw e;
    }
  }

  // Kısa geri bildirim: yeni okuma tek kısa titreşim ve tiz ses; zaten okunmuş kutu çift kısa titreşim ve pes ses.
  // iOS sesi ancak kullanıcı dokunuşundan sonra açar: sesHazirla() düğmeye basınca çağrılır.
  let ses = null;
  function sesHazirla() {
    try {
      const A = kok.AudioContext || kok.webkitAudioContext;
      if (!ses && A) ses = new A();
      if (ses && ses.state === 'suspended') ses.resume();
    } catch { ses = null; }
  }
  function geriBildirimAyari(tur, { sesSeviyesi, titresimDeseni } = {}) {
    return {
      sesSeviyesi: sesSeviyesi === 'hafif' ? 0.025 : sesSeviyesi === 'guclu' ? 0.10 : 0.06,
      titresim: titresimDeseni === 'kisa' ? 25 : tur === 'yeni' ? 35 : tur === 'zaten' ? [25, 50, 25] : [120, 60, 120]
    };
  }
  const TEKRAR_BILDIRIM_ARALIGI = 800;
  let sonTekrarBildirim = -Infinity;
  function bildir(tur, { ses: sesAcik = true, titresim = true, sessiz = false, sesSeviyesi, titresimDeseni, simdi = Date.now() } = {}) {
    if (sessiz) return false;
    if (tur === 'zaten') {
      if (simdi - sonTekrarBildirim < TEKRAR_BILDIRIM_ARALIGI) return false;
      sonTekrarBildirim = simdi;
    }
    const nav = kok.navigator;
    const ayar = geriBildirimAyari(tur, { sesSeviyesi, titresimDeseni });
    if (titresim && nav && typeof nav.vibrate === 'function') nav.vibrate(ayar.titresim);
    if (!sesAcik || !ses) return true;
    try {
      const o = ses.createOscillator();
      const g = ses.createGain();
      o.frequency.value = tur === 'yeni' ? 1320 : tur === 'zaten' ? 520 : 300;
      g.gain.value = ayar.sesSeviyesi;
      o.connect(g);
      g.connect(ses.destination);
      o.start();
      o.stop(ses.currentTime + (tur === 'yeni' ? 0.06 : 0.12));
    } catch { /* Ses çıkmazsa titreşim yeterli. */ }
    return true;
  }

  return {
    UYARI_METINLERI, TEKRAR_BILDIRIM_ARALIGI, dosemeler, adayBolgeler, gri, uyarlanirKontrast, kareKalitesiOlc, hareketOlc,
    dinamikKenarHesapla, uyarlanirAralikHesapla, kameraAnalizAyari, kameraHazirMi, geriBildirimAyari,
    bolgeImzasi, kutuOrtusmeOrani, bolgeDegismediMi, kodCokKucukMu, ekranKoordinati,
    okuyucuKur, cokluCoz, baslat, hataSinifla, sesHazirla, bildir, zxingHazirla
  };
});
