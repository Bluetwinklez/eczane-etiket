// Veritabaninda JSON olarak saklanan ayarlarin guvenli okunmasi.
// Kayit bozuksa (elle degistirilmis veri, eski ya da yarim yedek) program cokmez ve yanlis tipte deger
// kullanilmaz: o alan varsayilana doner.

// Ham metinden duz nesne; degilse bos nesne
function nesneOku(ham) {
  if (!ham) return {};
  try {
    const v = JSON.parse(ham);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

// Varsayilanla birlestirir: varsayilani null olmayan alanlarda yalnizca ayni tipteki (sayi ise sonlu) deger kabul edilir.
// denet: { alan: (deger) => boolean } ile alan bazinda ek kural verilebilir.
function tipliBirlestir(varsayilan, kayitli, denet = {}) {
  const sonuc = { ...varsayilan };
  for (const [k, v] of Object.entries(kayitli && typeof kayitli === 'object' && !Array.isArray(kayitli) ? kayitli : {})) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (Object.hasOwn(varsayilan, k) && varsayilan[k] !== null) {
      if (typeof v !== typeof varsayilan[k]) continue;
      if (typeof v === 'number' && !Number.isFinite(v)) continue;
    }
    if (denet[k] && !denet[k](v)) continue;
    sonuc[k] = v;
  }
  return sonuc;
}

module.exports = { nesneOku, tipliBirlestir };
