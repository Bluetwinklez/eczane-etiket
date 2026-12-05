const { okcOlustur } = require('./index');

function testAdaptoru({ yanitiKaybet = false, reddet = false } = {}) {
  const islemler = new Map();
  let sira = 0;
  const anahtar = (terminal, islemId) => JSON.stringify([terminal, islemId]);

  return okcOlustur({
    satisGonder(istek) {
      const kimlik = anahtar(istek.terminal, istek.islemId);
      const icerik = JSON.stringify(istek);
      const eski = islemler.get(kimlik);
      if (eski) {
        if (eski.icerik !== icerik) throw new Error('Bu ÖKC işlem kimliği başka bir içerikle kullanıldı.');
        return { ...eski.sonuc };
      }
      const sonuc = reddet
        ? { durum: 'reddedildi', fisNo: null, test: true }
        : { durum: 'onaylandi', fisNo: 'TEST-' + ++sira, test: true };
      islemler.set(kimlik, { icerik, sonuc });
      return yanitiKaybet && !reddet ? { durum: 'belirsiz', fisNo: null, test: true } : { ...sonuc };
    },
    durumSorgula(terminal, islemId) {
      const eski = islemler.get(anahtar(terminal, islemId));
      return eski ? { ...eski.sonuc } : { durum: 'bulunamadi', fisNo: null, test: true };
    }
  });
}

module.exports = { testAdaptoru };
