// Katalogdaki alış fiyatı stok girişinden yazılırken uyulan kurallar: tutarı sıfır ya da eksik satır fiyatı değiştirmez,
// yarısından fazla düşüş kullanıcıya sorulur, değişen her fiyat eski → yeni olarak döner.
const { kurus } = require('./faturaMaliyet');

const paraYaz = (n) => Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// adaylar: [{ ilac_id, ad, eski, yeni }]. onay: true düşenleri de yaz, false düşenlerde eski fiyat kalsın, yoksa sorulur.
function alisFiyatiKarari(adaylar, onay) {
  const gecerli = adaylar.filter((a) => a.yeni > 0);
  const dusen = gecerli.filter((a) => a.eski > 0 && a.yeni * 2 < a.eski);
  if (dusen.length && typeof onay !== 'boolean') {
    return { soru: {
      error: `Alış fiyatı yarısından fazla düşüyor: ${dusen.map((d) => `${d.ad} ${paraYaz(d.eski)} → ${paraYaz(d.yeni)} TL`).join(', ')}.`,
      kod: 'alis_dususu', dusenler: dusen
    } };
  }
  const yaz = onay === true ? gecerli : gecerli.filter((a) => !dusen.includes(a));
  return { yaz, degisen: yaz.filter((a) => kurus(a.eski || 0) !== kurus(a.yeni)) };
}

module.exports = { alisFiyatiKarari };
