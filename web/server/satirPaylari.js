// Satışta ödenen tutarın satırlara dağılımı tek yerde hesaplanır (iade, e-Arşiv, yazarkasa ve muhasebe paketi).
// Kampanya indirimi satis_kalemleri.ara_toplam içinde zaten kendi satırından düşülmüştür; satış geneli indirimi ve
// puan bu net tutarlar oranında bölünür. Kuruşlar satır sırasıyla biriktirilerek yuvarlanır: payların toplamı tutara eşittir.
// Satır indirimi saklanmamış eski satışta ara_toplam brüt tutardır (yoksa fiyat x adet alınır); indirimin hangi üründen
// geldiği bilinemediği için oranla bölünür.
// kalemler: [{ pay_kurus?, ara_toplam?, birim_fiyat, adet }]. Dönen: satır sırasıyla kuruş dizisi (ağırlık yoksa hepsi 0).
function satirPaylari(kalemler, tutar) {
  const odenen = Math.round(tutar * 100);
  const agirliklar = kalemler.map((k) => k.pay_kurus ?? Math.round((k.ara_toplam ?? k.birim_fiyat * k.adet) * 100));
  const toplamAgirlik = agirliklar.reduce((toplam, agirlik) => toplam + agirlik, 0);
  let birikenAgirlik = 0;
  let ayrilanKurus = 0;
  return agirliklar.map((agirlik) => {
    birikenAgirlik += agirlik;
    const simdiki = toplamAgirlik ? Math.round(odenen * birikenAgirlik / toplamAgirlik) : 0;
    const pay = simdiki - ayrilanKurus;
    ayrilanKurus = simdiki;
    return pay;
  });
}

module.exports = { satirPaylari };
