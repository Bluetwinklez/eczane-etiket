// Eczam ile ureticiye ozel YN OKC adaptoru arasindaki sozlesme.
const KIMLIK = /^[A-Za-z0-9._:-]{1,80}$/;
const TAM = (n) => Number.isSafeInteger(n) && n >= 0;

function kimlikDogrula(terminal, islemId) {
  if (typeof terminal !== 'string' || !KIMLIK.test(terminal) || typeof islemId !== 'string' || !KIMLIK.test(islemId)) {
    throw new Error('ÖKC terminal ve işlem kimliği geçersiz.');
  }
}

function satisDogrula(istek) {
  const { terminal, islemId, toplamKurus, kalemler, odemeler } = istek || {};
  kimlikDogrula(terminal, islemId);
  if (!TAM(toplamKurus) || toplamKurus === 0 || !Array.isArray(kalemler) || !kalemler.length || !Array.isArray(odemeler) || !odemeler.length) {
    throw new Error('ÖKC satış tutarı, ürün satırları ve ödeme bilgisi zorunludur.');
  }
  const urunler = kalemler.map((u) => {
    const { urunKodu, adet, tutarKurus, kdvBazPuan } = u || {};
    if (typeof urunKodu !== 'string' || !KIMLIK.test(urunKodu) || !TAM(adet) || adet === 0 ||
        !TAM(tutarKurus) || !TAM(kdvBazPuan) || kdvBazPuan > 10000) {
      throw new Error('ÖKC satış kalemi geçersiz.');
    }
    return { urunKodu, adet, tutarKurus, kdvBazPuan };
  });
  const tahsilat = odemeler.map((o) => {
    const { tur, tutarKurus } = o || {};
    // hediye_ceki / ozel_sigorta: cihazin 'diger' odeme tiplerine eslenir (canli cihazla denenmedi)
    if (!['nakit', 'kart', 'hediye_ceki', 'ozel_sigorta'].includes(tur) || !TAM(tutarKurus) || tutarKurus === 0) throw new Error('ÖKC ödeme satırı geçersiz.');
    return { tur, tutarKurus };
  });
  if (urunler.reduce((t, u) => t + u.tutarKurus, 0) !== toplamKurus ||
      tahsilat.reduce((t, o) => t + o.tutarKurus, 0) !== toplamKurus) {
    throw new Error('ÖKC ürün ve ödeme toplamları uyuşmuyor.');
  }
  return { terminal, islemId, toplamKurus, kalemler: urunler, odemeler: tahsilat };
}

function okcOlustur(adaptor) {
  if (adaptor && (typeof adaptor.satisGonder !== 'function' || typeof adaptor.durumSorgula !== 'function')) {
    throw new Error('ÖKC adaptörü satış ve durum sorgusu yöntemlerini sağlamalı.');
  }
  return {
    async satisGonder(istek) {
      if (!adaptor) return { durum: 'kapali', fisNo: null };
      return adaptor.satisGonder(satisDogrula(istek));
    },
    async durumSorgula(terminal, islemId) {
      if (!adaptor) return { durum: 'kapali', fisNo: null };
      kimlikDogrula(terminal, islemId);
      return adaptor.durumSorgula(terminal, islemId);
    }
  };
}

module.exports = { okcOlustur };
