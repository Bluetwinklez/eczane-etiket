// Yalnizca testte kaydedilen, ag erisimi gerektirmeyen adaptor.
function sahte(fiyatlar = {}) {
  return {
    async siparisGonder(form, { tekrarAnahtari }) {
      return { durum: 'gonderildi', siparis_no: tekrarAnahtari || String(form.siparis.id) };
    },
    async fiyatStokSorgula(barkodlar) {
      return barkodlar.filter((b) => Object.hasOwn(fiyatlar, b)).map((barkod) => ({ barkod, ...fiyatlar[barkod] }));
    },
    async durumSorgula() {
      return { durum: 'hazirlaniyor' };
    }
  };
}

module.exports = { sahte };
