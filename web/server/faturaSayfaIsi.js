// Fatura sayfalarının sunucudaki yerel OCR'ı (metin okuma ve maskeleme) ağır iş işçisinde çalışır: ana iş parçacığı
// (kasa, satış) beklemez. Sayfalar bilgisayardan çıkmaz. Aynı anda tek fatura okunur; işçi havuzunun öbür yeri raporlara kalır.
'use strict';
const M = require('./faturaKisiselMaske');

// 6 sayfa yavaş bilgisayarda birkaç dakika sürebilir
const ZAMAN_ASIMI_MS = 15 * 60 * 1000;
const tampon = (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v.buffer, v.byteOffset, v.byteLength));

// İşçi tarafı. Maskeleme hatası iş hatası değildir: nedeni sonuçla döner.
async function iscide({ is, gorseller, adlar, eczaneAdi }) {
  const sayfalar = gorseller.map((g) => ({ ...g, veri: tampon(g.veri) }));
  if (is === 'metin') return M.sayfaMetniOku(sayfalar);
  try {
    return await M.gorselleriMaskele(sayfalar, { adlar, eczaneAdi });
  } catch (err) {
    if (err instanceof M.MaskeHatasi) return { maskeNedeni: err.neden };
    throw err;
  }
}

let sira = Promise.resolve();
function isciyle(veri) {
  const is = sira.then(() => require('./agirIs').calistir('faturaSayfaOcr', veri, { zamanAsimi: ZAMAN_ASIMI_MS }));
  sira = is.catch(() => {});
  return is;
}

// ocr: test için yerine geçen OCR işlevi; işçiye taşınamadığından burada çalışır
async function metinOku(gorseller, { ocr = null } = {}) {
  return ocr ? M.sayfaMetniOku(gorseller, { ocr }) : isciyle({ is: 'metin', gorseller });
}
async function maskele(gorseller, { ocr = null, adlar = null, eczaneAdi = null } = {}) {
  if (ocr) return M.gorselleriMaskele(gorseller, { ocr, adlar, eczaneAdi });
  const sonuc = await isciyle({ is: 'maske', gorseller, adlar, eczaneAdi });
  if (sonuc.maskeNedeni) throw new M.MaskeHatasi(sonuc.maskeNedeni, M.NEDEN_METNI[sonuc.maskeNedeni]);
  return { ...sonuc, gorseller: sonuc.gorseller.map((g) => ({ ...g, veri: tampon(g.veri) })) };
}

module.exports = { iscide, metinOku, maskele };
