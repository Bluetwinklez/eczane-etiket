// Gorev etiketleri: ekip ici takip (eczacinin istegiyle sabit liste).
const ETIKETLER = {
  sgk_ret: 'SGK ret',
  rapor_bitiyor: 'Rapor bitiyor',
  eksik_ilac: 'Eksik ilaç',
  doktor: 'Doktor aranacak',
  veresiye: 'Veresiye',
  acil: 'Acil'
};

// Gecerli etiket listesi ya da hata metni; null/undefined "etiket yok" demektir
function etiketCoz(v) {
  if (v == null) return { etiketler: [] };
  if (!Array.isArray(v) || v.length > Object.keys(ETIKETLER).length) return { hata: 'Etiketler liste olmalı' };
  const sonuc = [];
  for (const e of v) {
    if (typeof e !== 'string' || !Object.hasOwn(ETIKETLER, e)) return { hata: 'Geçersiz etiket' };
    if (!sonuc.includes(e)) sonuc.push(e);
  }
  return { etiketler: sonuc };
}

function etiketOku(ham) {
  try {
    const v = JSON.parse(ham || '[]');
    return Array.isArray(v) ? v.filter((e) => typeof e === 'string' && Object.hasOwn(ETIKETLER, e)) : [];
  } catch {
    return [];
  }
}

module.exports = { ETIKETLER, etiketCoz, etiketOku };
