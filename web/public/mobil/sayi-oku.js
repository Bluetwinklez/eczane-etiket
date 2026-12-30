/* global module */
// Telefonda elle yazılan para ve adet: Türkçe yazımda nokta binlik, virgül ondalıktır ("1.000" = bin).
// Emin olunamayan yazım tahmin edilmez, reddedilir. Alan: data-sayi="en çok ondalık basamak", data-eksi.
(function (global) {
  'use strict';

  // Boş: null. Okunamayan: NaN. basamak: virgülden sonra kabul edilen en çok hane.
  function oku(ham, { basamak = 2, eksi = false } = {}) {
    let s = String(ham ?? '').trim().replace(/\s*(TL|₺)$/i, '');
    if (!s) return null;
    const isaret = eksi && s.startsWith('-') ? -1 : 1;
    if (isaret < 0) s = s.slice(1);
    let tam;
    let kesir;
    // Binlik gruplu ("1.000", "1.250,50") ya da virgül ondalıklı ("1250,5")
    let m = /^([1-9]\d{0,2}(?:\.\d{3})+|\d+)(?:,(\d+))?$/.exec(s);
    if (m) [, tam, kesir = ''] = m;
    else {
      // Nokta binlik olamıyorsa ondalıktır ("12.50", "0.5")
      m = /^(\d+)\.(\d+)$/.exec(s);
      if (!m) return NaN;
      [, tam, kesir] = m;
    }
    if (kesir.length > basamak) return NaN;
    return isaret * Number(tam.replaceAll('.', '') + (kesir ? '.' + kesir : ''));
  }

  // Kayıtlı sayıyı kutuya yazar: ondalık virgülle, binlik ayraçsız (geri okununca aynı sayı çıkar)
  const yaz = (v) => (v === null || v === undefined ? '' : String(v).replace('.', ','));

  // Alanı okur. Dokunulmamış kayıtlı değer, basamak sınırına takılmadan olduğu gibi kalır.
  function alan(girdi) {
    const kayitli = girdi.defaultValue;
    if (kayitli && girdi.value === kayitli) {
      const n = Number(kayitli.replace(',', '.'));
      if (Number.isFinite(n)) return n;
    }
    return oku(girdi.value, { basamak: Number(girdi.dataset.sayi), eksi: girdi.dataset.eksi !== undefined });
  }

  // Ayraçlı yazımda alanın altında nasıl okunduğunu gösterir
  if (global.document) {
    global.document.addEventListener('input', (e) => {
      const girdi = e.target;
      if (girdi?.dataset?.sayi === undefined) return;
      let not = girdi.nextElementSibling;
      if (!not?.classList.contains('sayi-okunan')) {
        not = global.document.createElement('small');
        not.className = 'sayi-okunan';
        not.setAttribute('role', 'status');
        girdi.after(not);
      }
      const n = alan(girdi);
      not.hidden = n === null || !/[.,]/.test(girdi.value);
      const yerel = global.EczamDil?.yerel || 'tr-TR';
      not.textContent = Number.isNaN(n) ? 'Sayı okunamadı' : n === null ? '' : `Okunan: ${n.toLocaleString(yerel, { maximumFractionDigits: 6 })}`;
    });
  }

  // Bazı depolar birim fiyatı iskontosu düşülmüş (net) yazar, oranı da ayrıca gösterir. Satırın tutarı miktar × fiyata eşitse
  // iskonto fiyatın içindedir; yeniden hesapta ikinci kez düşülmez.
  function iskontoFiyatta({ miktar, birim_fiyat, iskonto_orani, tutar }) {
    const [q, f, i, t] = [miktar, birim_fiyat, iskonto_orani, tutar].map((v) => (v === null || v === undefined || v === '' ? NaN : Number(v)));
    if (!(i > 0 && i < 100) || !(q > 0) || !(f > 0) || !(t > 0)) return false;
    const fark = Math.abs(q * f - t);
    return fark <= Math.max(0.02, q * 0.005 + 0.01) && fark < Math.abs(q * f * (1 - i / 100) - t);
  }

  global.SayiOku = { oku, yaz, alan, iskontoFiyatta };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.SayiOku;
})(typeof window !== 'undefined' ? window : globalThis);
