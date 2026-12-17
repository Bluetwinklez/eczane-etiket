// Eczam Mobil — raf sayımı kamerası: sürekli tarama ve bir karede birden çok kod.
// Tarayıcıda BarcodeDetector varsa (çoğu Android) karedeki bütün kodları tek seferde verir. Yoksa (iOS WebView,
// masaüstü) mevcut zxing kütüphanesiyle kare önce bütün hâlinde, sonra örtüşen döşemeler (2×2, 3×3) hâlinde
// çözülür; her döşemede bir kod bulunduğundan raftaki birçok kutu ardışık karelerde toplanır.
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
  function gri(rgba, genislik, yukseklik) {
    const n = genislik * yukseklik;
    const cikti = new Uint8ClampedArray(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) cikti[i] = (rgba[j] + 2 * rgba[j + 1] + rgba[j + 2]) >> 2;
    return cikti;
  }

  // Bütün kare için çok biçimli okuyucu (EAN-13 gibi düz barkodlar dahil), aday bölgeler için hızlı DataMatrix okuyucusu
  function okuyucuKur(Z) {
    const tam = new Z.MultiFormatReader();
    tam.setHints(new Map([[Z.DecodeHintType.POSSIBLE_FORMATS, BICIMLER.map((b) => Z.BarcodeFormat[b]).filter((b) => b !== undefined)]]));
    return { tam, dm: new Z.DataMatrixReader() };
  }

  // Bir parlaklık görüntüsünü çözer: önce bütün kare, sonra kod adayı bölgeler, sonra (varsa) yedek döşemeler.
  // Her metin bir kez döner; noktalar bütün karenin koordinatındadır.
  function cokluCoz(Z, okuyucu, parlaklik, genislik, yukseklik, { butun = true, aday = true, ekBolgeler = [] } = {}) {
    const kaynak = new Z.RGBLuminanceSource(parlaklik, genislik, yukseklik);
    const bulunan = new Map();
    const dene = (o, b) => {
      try {
        const tam = b.x === 0 && b.y === 0 && b.w === genislik && b.h === yukseklik;
        const parca = tam ? kaynak : kaynak.crop(b.x, b.y, b.w, b.h);
        const sonuc = o.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(parca)));
        const metin = sonuc.getText();
        const dataMatrix = sonuc.getBarcodeFormat() === Z.BarcodeFormat.DATA_MATRIX;
        const anahtar = okumaMetni(metin, dataMatrix);
        if (metin && !bulunan.has(anahtar)) {
          bulunan.set(anahtar, { metin, dataMatrix, noktalar: (sonuc.getResultPoints() || []).filter(Boolean).map((p) => ({ x: p.getX() + b.x, y: p.getY() + b.y })) });
        }
      } catch { /* Bu bölgede okunabilir kod yok. */ }
      if (typeof o.reset === 'function') o.reset();
    };
    if (butun) dene(okuyucu.tam, { x: 0, y: 0, w: genislik, h: yukseklik });
    if (aday) for (const b of adayBolgeler(parlaklik, genislik, yukseklik)) dene(okuyucu.dm, b);
    for (const b of ekBolgeler) dene(okuyucu.dm, b);
    return [...bulunan.values()];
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

  function hataSinifla(e) {
    const ad = (e && e.name) || '';
    if (ad === 'NotAllowedError' || ad === 'SecurityError' || ad === 'PermissionDeniedError') return 'izin';
    if (ad === 'NotFoundError' || ad === 'OverconstrainedError' || ad === 'DevicesNotFoundError') return 'yok';
    if (ad === 'NotReadableError' || ad === 'TrackStartError' || ad === 'AbortError') return 'mesgul';
    if (ad === 'GuvensizBaglanti') return 'guvensiz';
    return 'diger';
  }

  // kapsayici: video ve katmanın çizileceği eleman. okundu(liste) her karede bulunan kodlarla çağrılır ve
  // Her kodun durumundan çerçevenin rengi ve simgesi seçilir.
  async function baslat(kapsayici, { okundu, durumlar, aralik = 140 } = {}) {
    const md = kok.navigator && kok.navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function') {
      const e = new Error(kok.isSecureContext === false ? 'Kamera yalnız güvenli (https) bağlantıda açılır.' : 'Bu cihazda kamera kullanılamıyor.');
      e.name = kok.isSecureContext === false ? 'GuvensizBaglanti' : 'NotFoundError';
      throw e;
    }
    const akis = await md.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false
    });
    let calisiyor = true;
    let duraklatildi = false;
    let zaman = null;
    const iz = akis.getVideoTracks()[0];
    const durdur = () => {
      calisiyor = false;
      clearTimeout(zaman);
      akis.getTracks().forEach((t) => t.stop());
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
      const Z = detektor ? null : await zxingHazirla();
      if (!calisiyor) return null;
      const okuyucu = Z ? okuyucuKur(Z) : null;
      const tuval = kok.document.createElement('canvas');
      const baglam = tuval.getContext('2d', { willReadFrequently: true });
      const doseme = { liste: null, sira: 0, boyut: '' };
      const kutular = new Map();

      const ciz = () => {
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (!w || !h) return;
        if (katman.width !== w || katman.height !== h) { katman.width = w; katman.height = h; }
        const c = katman.getContext('2d');
        c.clearRect(0, 0, w, h);
        const simdi = Date.now();
        const cizgi = Math.max(3, Math.round(w / 240));
        c.font = `bold ${Math.max(20, Math.round(w / 32))}px sans-serif`;
        for (const [metin, k] of kutular) {
          if (simdi - k.zaman > 700) {
            kutular.delete(metin);
            continue;
          }
          const xs = k.noktalar.map((p) => p.x);
          const ys = k.noktalar.map((p) => p.y);
          const pay = Math.max(8, (Math.max(...xs) - Math.min(...xs)) * 0.2);
          const x = Math.min(...xs) - pay;
          const y = Math.min(...ys) - pay;
          c.lineWidth = cizgi;
          c.strokeStyle = k.durum.renk;
          c.strokeRect(x, y, Math.max(...xs) - x + pay, Math.max(...ys) - y + pay);
          c.strokeStyle = '#0b1320';
          c.fillStyle = k.durum.renk;
          c.strokeText(k.durum.simge, Math.max(0, x), Math.max(w / 32, y));
          c.fillText(k.durum.simge, Math.max(0, x), Math.max(w / 32, y));
        }
      };

      async function kareyiCoz() {
        if (detektor) {
          const sonuc = await detektor.detect(video);
          return sonuc.map((s) => ({ metin: s.rawValue, dataMatrix: s.format === 'data_matrix', noktalar: (s.cornerPoints || []).map((p) => ({ x: p.x, y: p.y })) }));
        }
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        if (!vw || !vh) return [];
        const olcek = Math.min(1, EN_BUYUK_KENAR / Math.max(vw, vh));
        const w = Math.round(vw * olcek);
        const h = Math.round(vh * olcek);
        if (tuval.width !== w || tuval.height !== h) { tuval.width = w; tuval.height = h; }
        baglam.drawImage(video, 0, 0, w, h);
        const parlaklik = gri(baglam.getImageData(0, 0, w, h).data, w, h);
        if (doseme.boyut !== `${w}x${h}`) {
          doseme.liste = dosemeler(w, h, [2, 3]);
          doseme.boyut = `${w}x${h}`;
          doseme.sira = 0;
        }
        // Aday bölgeler bulunamazsa (çok küçük ya da bitişik kodlar) her karede sıradaki bir döşeme de denenir
        const ekBolgeler = [doseme.liste[doseme.sira]];
        doseme.sira = (doseme.sira + 1) % doseme.liste.length;
        return cokluCoz(Z, okuyucu, parlaklik, w, h, { ekBolgeler }).map((s) => ({ ...s, noktalar: s.noktalar.map((p) => ({ x: p.x / olcek, y: p.y / olcek })) }));
      }

      async function tur() {
        zaman = null;
        if (!calisiyor) return;
        if (!duraklatildi && video.readyState >= 2 && kapsayici.isConnected) {
          try {
            const bulunan = await kareyiCoz();
            if (calisiyor && bulunan.length) {
              const metinler = bulunan.map((b) => okumaMetni(b.metin, b.dataMatrix));
              const sonuclar = okundu(metinler) || [];
              bulunan.forEach((b, i) => {
                const durum = durumlar?.[sonuclar[i]];
                if (durum && b.noktalar.length) kutular.set(metinler[i], { noktalar: b.noktalar, durum, zaman: Date.now() });
              });
            }
          } catch { /* Tek karelik çözme hatası taramayı durdurmaz. */ }
          ciz();
        }
        if (!kapsayici.isConnected) return durdur();
        if (calisiyor) zaman = setTimeout(tur, aralik);
      }
      zaman = setTimeout(tur, 0);

      let fenerAcik = false;
      return {
        motor: detektor ? 'barcode-detector' : 'zxing',
        dur: durdur,
        duraklat() { duraklatildi = true; },
        devam() { duraklatildi = false; },
        fener: yetenek.torch ? async () => {
          await iz.applyConstraints({ advanced: [{ torch: !fenerAcik }] });
          fenerAcik = !fenerAcik;
          return fenerAcik;
        } : null,
        // Tek seferlik odak (destekleniyorsa), sonra sürekli odağa döner
        odakla: odakModlari.includes('single-shot') || odakModlari.includes('continuous') ? async () => {
          const mod = odakModlari.includes('single-shot') ? 'single-shot' : 'continuous';
          await iz.applyConstraints({ advanced: [{ focusMode: mod }] });
          if (mod !== 'continuous' && odakModlari.includes('continuous')) setTimeout(() => iz.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {}), 1500);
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
  function bildir(tur, { ses: sesAcik = true, titresim = true } = {}) {
    const nav = kok.navigator;
    if (titresim && nav && typeof nav.vibrate === 'function') nav.vibrate(tur === 'yeni' ? 35 : tur === 'zaten' ? [25, 50, 25] : [120, 60, 120]);
    if (!sesAcik || !ses) return;
    try {
      const o = ses.createOscillator();
      const g = ses.createGain();
      o.frequency.value = tur === 'yeni' ? 1320 : tur === 'zaten' ? 520 : 300;
      g.gain.value = 0.06;
      o.connect(g);
      g.connect(ses.destination);
      o.start();
      o.stop(ses.currentTime + (tur === 'yeni' ? 0.06 : 0.12));
    } catch { /* Ses çıkmazsa titreşim yeterli. */ }
  }

  return { dosemeler, adayBolgeler, gri, okuyucuKur, cokluCoz, baslat, hataSinifla, sesHazirla, bildir, zxingHazirla };
});
