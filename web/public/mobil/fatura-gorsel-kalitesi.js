// Eczam Fatura Tara icin saf fotograf kalite olcer.
// Ortak API: window.FaturaGorselKalitesi.degerlendir(width, height, rgba)
window.FaturaGorselKalitesi = (() => {
  'use strict';

  const MIN_KISA_KENAR = 720;
  const MIN_KONTRAST_ARALIGI = 64;
  const ALT_YUZDELIK = 0.02;
  const UST_YUZDELIK = 0.02;
  const MIN_OPAKLIK = 128;

  function kontrastDusukMu(rgba) {
    if (!rgba || typeof rgba.length !== 'number' || rgba.length < 4) return false;

    const hist = new Uint32Array(256);
    let toplam = 0;

    for (let i = 0; i + 3 < rgba.length; i += 4) {
      if (rgba[i + 3] < MIN_OPAKLIK) continue;
      const parlaklik = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
      const deger = parlaklik < 0 ? 0 : parlaklik > 255 ? 255 : parlaklik;
      hist[deger]++;
      toplam++;
    }

    if (toplam === 0) return false;

    const altEsik = toplam * ALT_YUZDELIK;
    const ustEsik = toplam * UST_YUZDELIK;
    let alt = 0;
    let ust = 255;
    let sayac = 0;

    for (let i = 0; i < 256; i++) {
      sayac += hist[i];
      if (sayac >= altEsik) {
        alt = i;
        break;
      }
    }

    sayac = 0;
    for (let i = 255; i >= 0; i--) {
      sayac += hist[i];
      if (sayac >= ustEsik) {
        ust = i;
        break;
      }
    }

    return ust - alt < MIN_KONTRAST_ARALIGI;
  }

  function degerlendir(width, height, rgba) {
    const uyarilar = [];
    const w = Number(width);
    const h = Number(height);

    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 && Math.min(w, h) < MIN_KISA_KENAR) {
      uyarilar.push('dusuk-cozunurluk');
    }

    if (kontrastDusukMu(rgba)) {
      uyarilar.push('dusuk-kontrast');
    }

    return uyarilar;
  }

  return Object.freeze({ degerlendir });
})();
