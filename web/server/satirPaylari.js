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

// Nakit ve kartla bolunmus satisin iadesi, satistaki nakit/kart oraniyla ayrilir. Pay birikimli yuvarlanir: parca iadelerin
// nakit toplami satisin nakdine, kart toplami kartina kurusu kurusuna esit olur (kasa kapanisi, muhasebe ve iade fisi ayni pay).
// oncekiIade: bu satisin daha once iade edilen tutari. Donen: { nakit, kart } (TL).
function iadeOdemePaylari({ nakit, toplam }, oncekiIade, tutar) {
  const kurus = (n) => Math.round(n * 100);
  const payi = (n) => (toplam ? Math.round(kurus(n) * kurus(nakit) / kurus(toplam)) : 0);
  const nakitPay = payi(oncekiIade + tutar) - payi(oncekiIade);
  return { nakit: nakitPay / 100, kart: (kurus(tutar) - nakitPay) / 100 };
}

module.exports = { satirPaylari, iadeOdemePaylari };
