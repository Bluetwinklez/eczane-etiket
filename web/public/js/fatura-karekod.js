// Eczam fatura karekodu: masaüstünden yüklenen fotoğraf/PDF sayfalarında e-Fatura / e-Arşiv karekodunu
// (GİB JSON) tarayıcıda çözer. Yeni paket yok: varsa BarcodeDetector, yoksa / bulamazsa mevcut
// /mobil/vendor/zxing.min.js. Sayfa cihazdan çıkmaz; yalnız çözülen metin yükleme isteğinde `qr` olarak gider
// ve sunucu onu yeniden doğrular (faturaOku.qrCoz).
//
// Telefon fotoğrafında karekod sayfanın küçük bir parçasıdır: önce bütün sayfa, sonra küçültülmüş sayfa,
// sonra üst bölgelerden başlayarak dört köşe ve yarılar (büyütülerek), uyarlanır kontrast denenir; sayfa dönüşleri (90/180/270°) yalnız yatay fotoğraflarda denenir
// (dik sayfada ZXing zaten yönden bağımsızdır; karekodsuz PDF sayfası yüklemeyi bekletmesin).
// Geçerli e-Fatura karekodu bulunan ilk denemede durulur. Saf çekirdek (plan, örnekleme, kontrast, doğrulama)
// Node altında test edilir.
/* global module */
(function (kok, fabrika) {
  const api = fabrika(kok);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else kok.FaturaKarekod = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (kok) {
  'use strict';
  const EN_UZUN_METIN = 4000; // sunucu `qr` alanını bu uzunlukta keser
  const KAYNAK_KENAR = 3000; // tuvale çizilen sayfanın en uzun kenarı
  const KUCUK_KENAR = 1200; // bütün sayfanın küçültülmüş denemesi
  const BOLGE_HEDEF = 1400; // bölge bu kenara büyütülür/küçültülür
  const EN_COK_PIKSEL = 4500000; // tek denemede çözücüye giden en fazla piksel
  const SURE_SINIRI = 12000; // bir yüklemede karekod aramaya ayrılan en uzun süre (ms)

  // Oransal bölgeler (x, y, genişlik, yükseklik). e-Fatura karekodu çoğunlukla üst bölgede, sıklıkla sağ üsttedir.
  const BOLGELER = [
    ['sag-ust', 0.5, 0, 0.5, 0.5],
    ['ust-orta', 0.25, 0, 0.5, 0.5],
    ['sol-ust', 0, 0, 0.5, 0.5],
    ['sag-ust-dar', 0.6, 0, 0.4, 0.3],
    ['ust-yari', 0, 0, 1, 0.5],
    ['sag-alt', 0.5, 0.5, 0.5, 0.5],
    ['sol-alt', 0, 0.5, 0.5, 0.5],
    ['alt-yari', 0, 0.5, 1, 0.5],
    ['sag-yari', 0.5, 0, 0.5, 1],
    ['sol-yari', 0, 0, 0.5, 1]
  ];

  // Sunucudaki doğrulayıcının (server/faturaOku.js qrCoz) istemci aynası: JSON nesnesi ve anahtarlarda
  // (küçük harf, boşluksuz) no, ettn ya da vkntckn dolu olmalı. Sunucu her durumda yeniden doğrular.
  function karekodGecerliMi(metin) {
    if (typeof metin !== 'string' || !metin.trim() || metin.length > EN_UZUN_METIN) return false;
    let v;
    try {
      v = JSON.parse(metin.trim());
    } catch {
      return false;
    }
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const k = {};
    for (const [a, b] of Object.entries(v)) k[a.toLowerCase().replace(/\s/g, '')] = b;
    return Boolean(k.no || k.ettn || k.vkntckn);
  }

  const sinirla = (n, alt, ust) => Math.min(ust, Math.max(alt, n));
  const yuvarla = (n) => Math.round(n * 100) / 100;

  function olcekSinirla(bolge, olcek) {
    const piksel = bolge.w * bolge.h * olcek * olcek;
    return piksel > EN_COK_PIKSEL ? yuvarla(Math.sqrt(EN_COK_PIKSEL / (bolge.w * bolge.h))) : olcek;
  }

  // Bölge, saat yönünde `aci` kadar döndürülmüş sayfanın koordinatlarındadır.
  function yonPlani(genislik, yukseklik, aci) {
    const W = Math.max(1, Math.round(genislik));
    const H = Math.max(1, Math.round(yukseklik));
    const tam = { x: 0, y: 0, w: W, h: H };
    const plan = [{ ad: 'tam', bolge: tam, olcek: olcekSinirla(tam, 1), kontrast: false }];
    const kucuk = yuvarla(KUCUK_KENAR / Math.max(W, H));
    if (kucuk < 0.8) plan.push({ ad: 'tam-kucuk', bolge: tam, olcek: kucuk, kontrast: false });
    const bolgeler = BOLGELER.map(([ad, ox, oy, ow, oh]) => {
      const x = Math.floor(W * ox);
      const y = Math.floor(H * oy);
      const bolge = { x, y, w: Math.max(1, Math.min(W - x, Math.round(W * ow))), h: Math.max(1, Math.min(H - y, Math.round(H * oh))) };
      const olcek = olcekSinirla(bolge, yuvarla(sinirla(BOLGE_HEDEF / Math.max(bolge.w, bolge.h), 0.5, 3)));
      return { ad, bolge, olcek };
    });
    // Çok küçük görüntüde bölge denemesi anlamsızdır (karekod zaten bütün sayfada denendi)
    const bolgeAnlamli = Math.min(W, H) >= 200;
    if (bolgeAnlamli) for (const b of bolgeler) plan.push({ ...b, kontrast: false });
    plan.push({ ad: 'tam', bolge: tam, olcek: plan[0].olcek, kontrast: true });
    if (bolgeAnlamli) for (const b of bolgeler) plan.push({ ...b, kontrast: true });
    return plan.map((p) => ({ ...p, aci }));
  }

  function denemePlani(genislik, yukseklik) {
    const duz = yonPlani(genislik, yukseklik, 0);
    // Dik sayfa (PDF sayfası, dik çekilmiş fiş) döndürülmez: karekodsuz belgede yükleme 12 sn beklemesin.
    if (genislik <= yukseklik) return [...duz.filter((p) => !p.kontrast), ...duz.filter((p) => p.kontrast)];
    const donmus = [90, 180, 270].flatMap((aci) => aci === 180
      ? yonPlani(genislik, yukseklik, aci) : yonPlani(yukseklik, genislik, aci));
    // Yatay fotoğrafta tam sayfa dönüşleri kontrasttan önce denenir. Dikey sayfada ilk geçiş
    // (bölgeler ve kontrast) başarısız olursa dönüşlere geçilir. Tüm adımlar aynı süreyi paylaşır.
    const erken = (p) => genislik > yukseklik && !p.kontrast && (p.ad === 'tam' || p.ad === 'tam-kucuk');
    return [...duz.filter((p) => !p.kontrast), ...donmus.filter(erken),
      ...duz.filter((p) => p.kontrast), ...donmus.filter((p) => !erken(p))];
  }

  // RGBA -> parlaklık (0-255)
  function gri(rgba, genislik, yukseklik) {
    const n = genislik * yukseklik;
    const cikti = new Uint8ClampedArray(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) cikti[i] = (rgba[j] + 2 * rgba[j + 1] + rgba[j + 2]) >> 2;
    return cikti;
  }

  // Bir bölgeyi çift doğrusal örneklemeyle istenen ölçeğe getirir (gri görüntü)
  function ornekle(parlaklik, genislik, bolge, olcek) {
    const dw = Math.max(1, Math.round(bolge.w * olcek));
    const dh = Math.max(1, Math.round(bolge.h * olcek));
    if (olcek === 1 && bolge.x === 0 && bolge.y === 0 && bolge.w === genislik && dh * dw === parlaklik.length) {
      return { veri: parlaklik, genislik: dw, yukseklik: dh };
    }
    const cikti = new Uint8ClampedArray(dw * dh);
    const sx = bolge.w / dw;
    const sy = bolge.h / dh;
    const xSon = bolge.x + bolge.w - 1;
    const ySon = bolge.y + bolge.h - 1;
    for (let y = 0; y < dh; y++) {
      const fy = sinirla(bolge.y + (y + 0.5) * sy - 0.5, bolge.y, ySon);
      const y0 = Math.floor(fy);
      const y1 = Math.min(ySon, y0 + 1);
      const ay = fy - y0;
      const s0 = y0 * genislik;
      const s1 = y1 * genislik;
      for (let x = 0; x < dw; x++) {
        const fx = sinirla(bolge.x + (x + 0.5) * sx - 0.5, bolge.x, xSon);
        const x0 = Math.floor(fx);
        const x1 = Math.min(xSon, x0 + 1);
        const ax = fx - x0;
        const ust = parlaklik[s0 + x0] * (1 - ax) + parlaklik[s0 + x1] * ax;
        const alt = parlaklik[s1 + x0] * (1 - ax) + parlaklik[s1 + x1] * ax;
        cikti[y * dw + x] = ust * (1 - ay) + alt * ay;
      }
    }
    return { veri: cikti, genislik: dw, yukseklik: dh };
  }

  // Gri görüntüyü kayıpsız çeyrek turlarla döndürür; kaynak pikseller değişmez.
  function dondur(goruntu, aci) {
    if (!aci) return goruntu;
    const { veri, genislik: w, yukseklik: h } = goruntu;
    const dw = aci === 180 ? w : h;
    const dh = aci === 180 ? h : w;
    const cikti = new Uint8ClampedArray(veri.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = aci === 90 ? h - 1 - y : aci === 180 ? w - 1 - x : y;
        const dy = aci === 90 ? x : aci === 180 ? h - 1 - y : w - 1 - x;
        cikti[dy * dw + dx] = veri[y * w + x];
      }
    }
    return { veri: cikti, genislik: dw, yukseklik: dh };
  }

  // Uyarlanır kontrast (soluk baskı, gölgeli fotoğraf): en koyu %0,5 siyaha, kâğıt rengi (ortanca; kâğıt koyuysa
  // en açık %0,5) beyaza gerilir. Karekod sayfanın küçük bir parçası olduğundan alt sınır dar tutulur.
  function kontrastGer(parlaklik) {
    const hist = new Uint32Array(256);
    const n = parlaklik.length;
    for (let i = 0; i < n; i++) hist[parlaklik[i]]++;
    const yuzdelik = (oran) => {
      const hedef = Math.max(1, Math.floor(n * oran));
      let birikim = 0;
      for (let v = 0; v < 256; v++) if ((birikim += hist[v]) >= hedef) return v;
      return 255;
    };
    const alt = yuzdelik(0.005);
    const ortanca = yuzdelik(0.5);
    const enAcik = yuzdelik(0.995);
    const ust = ortanca - alt >= (enAcik - alt) / 2 ? ortanca : enAcik;
    const aralik = ust - alt;
    if (aralik < 8 || (alt === 0 && ust === 255)) return parlaklik;
    const olcek = 255 / aralik;
    const cikti = new Uint8ClampedArray(n);
    for (let i = 0; i < n; i++) {
      const v = parlaklik[i];
      cikti[i] = v <= alt ? 0 : v >= ust ? 255 : Math.round((v - alt) * olcek);
    }
    return cikti;
  }

  // Tek bir gri görüntüyü ZXing QR okuyucusuyla çözer; okunamazsa null
  // Konum işaretleri bulunup çözülemeyen (biçim/sağlama hatası) karekod "karekod benzeri" sayılır; bayrak.qrBenzeri işaretlenir.
  function zxingCoz(Z, okuyucu, ipucu, goruntu, bayrak = null) {
    try {
      const kaynak = new Z.RGBLuminanceSource(goruntu.veri, goruntu.genislik, goruntu.yukseklik);
      return okuyucu.decode(new Z.BinaryBitmap(new Z.HybridBinarizer(kaynak)), ipucu).getText() || null;
    } catch (err) {
      if (bayrak && err && ((Z.FormatException && err instanceof Z.FormatException) || (Z.ChecksumException && err instanceof Z.ChecksumException) || /^(Format|Checksum)Exception$/.test(err.name || ''))) bayrak.qrBenzeri = true;
      return null;
    } finally {
      if (typeof okuyucu.reset === 'function') okuyucu.reset();
    }
  }

  // Gri sayfa görüntüsünde planı sırayla dener; ilk geçerli e-Fatura karekodu döner.
  // denemeler verilirse her denemenin adı/ölçeği/kontrastı ve sonucu içine yazılır (test ve tanı için).
  function parlakliktanOku(Z, parlaklik, genislik, yukseklik, { sonTarih = Infinity, denemeler = null, simdi = () => Date.now(), bayrak = null } = {}) {
    if (!Z || typeof Z.QRCodeReader !== 'function') return null;
    const okuyucu = new Z.QRCodeReader();
    const ipucu = new Map([[Z.DecodeHintType.TRY_HARDER, true]]);
    const kaynak = { veri: parlaklik, genislik, yukseklik };
    let sayfa = kaynak;
    let sayfaAcisi = 0;
    for (const adim of denemePlani(genislik, yukseklik)) {
      if (simdi() > sonTarih) break;
      if (sayfaAcisi !== adim.aci) {
        sayfa = dondur(kaynak, adim.aci);
        sayfaAcisi = adim.aci;
      }
      let goruntu = ornekle(sayfa.veri, sayfa.genislik, adim.bolge, adim.olcek);
      if (adim.kontrast) {
        const gerilmis = kontrastGer(goruntu.veri);
        if (gerilmis === goruntu.veri) continue; // germe bir şey değiştirmedi; aynı deneme tekrarlanmaz
        goruntu = { ...goruntu, veri: gerilmis };
      }
      if (simdi() > sonTarih) break;
      const metin = zxingCoz(Z, okuyucu, ipucu, goruntu, bayrak);
      const gecerli = karekodGecerliMi(metin);
      if (denemeler) denemeler.push({ ad: adim.ad, aci: adim.aci, olcek: adim.olcek, kontrast: adim.kontrast, metin, gecerli });
      if (gecerli) return metin.trim();
    }
    return null;
  }

  // ---------- Tarayıcı (yalnız tarayıcıda) ----------
  let zxingSozu = null;
  function zxingHazirla() {
    const Z = kok.ZXing;
    if (Z && !Z._tembel && typeof Z.QRCodeReader === 'function') return Promise.resolve(Z);
    if (!zxingSozu) {
      zxingSozu = (async () => {
        if (Z && Z._tembel && typeof Z.yukle === 'function') await Z.yukle();
        else {
          await new Promise((tamam, hata) => {
            const s = kok.document.createElement('script');
            s.src = '/mobil/vendor/zxing.min.js';
            s.onload = tamam;
            s.onerror = () => { s.remove(); hata(new Error('Karekod kütüphanesi yüklenemedi.')); };
            kok.document.head.appendChild(s);
          });
        }
        if (!kok.ZXing || kok.ZXing._tembel || typeof kok.ZXing.QRCodeReader !== 'function') throw new Error('Karekod kütüphanesi yüklenemedi.');
        return kok.ZXing;
      })().catch((err) => {
        zxingSozu = null;
        throw err;
      });
    }
    return zxingSozu;
  }

  async function detektorKur() {
    const D = kok.BarcodeDetector;
    if (typeof D !== 'function') return null;
    try {
      const destek = typeof D.getSupportedFormats === 'function' ? await D.getSupportedFormats() : [];
      return destek.includes('qr_code') ? new D({ formats: ['qr_code'] }) : null;
    } catch {
      return null;
    }
  }

  // Kaynak: File/Blob, data URL ya da adres (aynı köken), tuval ya da ImageBitmap
  async function gorselAc(kaynak) {
    if (typeof kaynak === 'string') {
      const img = new kok.Image();
      img.decoding = 'async';
      await new Promise((tamam, hata) => {
        img.onload = tamam;
        img.onerror = () => hata(new Error('Görsel yüklenemedi'));
        img.src = kaynak;
      });
      return { cizilebilir: img, genislik: img.naturalWidth || img.width, yukseklik: img.naturalHeight || img.height, kapat() {} };
    }
    if (kaynak && typeof kaynak.getContext === 'function') {
      return { cizilebilir: kaynak, genislik: kaynak.width, yukseklik: kaynak.height, kapat() {} };
    }
    if (kaynak && typeof kaynak.close === 'function' && kaynak.width) {
      return { cizilebilir: kaynak, genislik: kaynak.width, yukseklik: kaynak.height, kapat() {} };
    }
    const bmp = await kok.createImageBitmap(kaynak);
    return { cizilebilir: bmp, genislik: bmp.width, yukseklik: bmp.height, kapat: () => bmp.close?.() };
  }

  async function sayfaOku(kaynak, Z, detektor, sonTarih, bayrak = null) {
    let gorsel;
    try {
      gorsel = await gorselAc(kaynak);
    } catch {
      return null;
    }
    try {
      if (!gorsel.genislik || !gorsel.yukseklik) return null;
      if (detektor) {
        try {
          const bulunan = await detektor.detect(gorsel.cizilebilir);
          const uygun = (bulunan || []).map((b) => b.rawValue).find(karekodGecerliMi);
          if (uygun) return uygun.trim();
          if (bayrak && (bulunan || []).some((b) => !b.rawValue)) bayrak.qrBenzeri = true;
        } catch { /* yerel çözücü bu görüntüyü okuyamadı; ZXing denenir */ }
      }
      if (!Z) return null;
      const o = Math.min(1, KAYNAK_KENAR / Math.max(gorsel.genislik, gorsel.yukseklik));
      const w = Math.max(1, Math.round(gorsel.genislik * o));
      const h = Math.max(1, Math.round(gorsel.yukseklik * o));
      const c = kok.document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.fillStyle = '#fff';
      g.fillRect(0, 0, w, h);
      g.drawImage(gorsel.cizilebilir, 0, 0, w, h);
      const parlaklik = gri(g.getImageData(0, 0, w, h).data, w, h);
      c.width = 0;
      c.height = 0;
      return parlakliktanOku(Z, parlaklik, w, h, { sonTarih, bayrak });
    } catch {
      return null;
    } finally {
      gorsel.kapat();
    }
  }

  // Sayfaları sırayla tarar; ilk geçerli e-Fatura karekodunun metnini (yoksa null) döner. Hiç hata fırlatmaz:
  // karekod yalnız yardımcı veridir, bulunamaması yüklemeyi durdurmaz.
  // durum verilirse karekod benzeri ama çözülemeyen desen görüldüğünde durum.qrBenzeri = true yazılır.
  async function oku(kaynaklar, { sureSiniri = SURE_SINIRI, durum = null } = {}) {
    const liste = (Array.isArray(kaynaklar) ? kaynaklar : [kaynaklar]).filter(Boolean);
    if (!liste.length) return null;
    const sonTarih = Date.now() + sureSiniri;
    const detektor = await detektorKur();
    const Z = await zxingHazirla().catch(() => null);
    if (!Z && !detektor) return null;
    for (const kaynak of liste) {
      if (Date.now() > sonTarih) break;
      const metin = await sayfaOku(kaynak, Z, detektor, sonTarih, durum);
      if (metin) return metin;
    }
    return null;
  }

  return { karekodGecerliMi, denemePlani, ornekle, dondur, kontrastGer, gri, parlakliktanOku, oku, BOLGELER };
});
