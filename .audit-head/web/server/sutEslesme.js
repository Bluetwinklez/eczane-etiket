// Yuklu resmi SUT listelerinin (EK-4/D muafiyet gruplari, EK-4/F kurallari) bir ilacla eslestirilmesi.
// SUT / ICD-10 sayfasi (routes/sgk.js) ve Recete Kontrol ayni eslestirmeyi kullanir.
const { db } = require('./db');
const S = require('./sgk');

function gruplariGetir(idler) {
  if (!idler.length) return [];
  const yer = idler.map(() => '?').join(',');
  const gruplar = db.prepare(`SELECT * FROM sgk_ek4d_gruplar WHERE id IN (${yer}) ORDER BY id`).all(...idler);
  const icdler = db.prepare(`SELECT grup_id, icd, ad FROM sgk_ek4d_icd WHERE grup_id IN (${yer})`).all(...idler);
  const ilaclar = db.prepare(`SELECT grup_id, no, ad, endikasyon, kosul FROM sgk_ek4d_ilaclar WHERE grup_id IN (${yer}) ORDER BY rowid`).all(...idler);
  return gruplar.map((g) => ({
    ...g,
    araliklar: JSON.parse(g.araliklar || '[]'),
    icd: icdler.filter((x) => x.grup_id === g.id).map(({ icd, ad }) => ({ kod: icd, ad })),
    ilaclar: ilaclar.filter((x) => x.grup_id === g.id).map(({ no, ad, endikasyon, kosul }) => ({ no, ad, endikasyon: !!endikasyon, kosul }))
  }));
}

// EK-4/D: ilacin gectigi gruplar (grup_id → eslesen madde; etken madde eslesmesi sinif eslesmesinden onceliklidir)
function ek4dEslesen(anahtar, maddeler) {
  const eslesen = new Map();
  for (const m of maddeler) {
    const tur = S.maddeEslesir(m.ad, anahtar);
    if (!tur) continue;
    const onceki = eslesen.get(m.grup_id);
    if (!onceki || (onceki.eslesme === 'sinif' && tur === 'etken')) eslesen.set(m.grup_id, { ...m, endikasyon: !!m.endikasyon, eslesme: tur });
  }
  return eslesen;
}

// EK-4/E ve EK-4/F: yalnizca madde basliginda (ilac adlari) gecen etken madde; kosul metnindeki gecisler yanlis eslesme uretir
function kuralEslesen(anahtar, kurallar) {
  const uzun = anahtar.anahtarlar.filter((a) => a.length >= 5).map((a) => a.replace(/ /g, ''));
  if (!uzun.length) return [];
  return kurallar.filter((k) => {
    const f = S.fonetik(k.baslik || '').replace(/ /g, '');
    return uzun.some((a) => f.includes(a));
  });
}

// Recete kontrolu icin hazirlik: listeler bir kez okunur, her ilac icin `bilgi(ilac, tanilar)` cagrilir
function sutHazirla() {
  const maddeler = db.prepare('SELECT grup_id, no, ad, endikasyon, kosul FROM sgk_ek4d_ilaclar').all();
  const ek4f = db.prepare("SELECT liste, grup, no, baslik, metin FROM sgk_kurallar WHERE liste = 'EK-4F'").all();
  const yuklu = maddeler.length > 0 || ek4f.length > 0;
  const grupOnbellek = new Map();
  return {
    yuklu,
    bilgi(ilac, tanilar) {
      const anahtar = { anahtarlar: S.etkenAnahtarlari(ilac.etken_madde, ilac.atc_adi), atc: ilac.atc_kodu || null };
      if (!anahtar.anahtarlar.length && !anahtar.atc) return { ek4d: [], ek4f: [] };
      const eslesen = ek4dEslesen(anahtar, maddeler);
      const eksik = [...eslesen.keys()].filter((id) => !grupOnbellek.has(id));
      for (const g of gruplariGetir(eksik)) grupOnbellek.set(g.id, g);
      const ek4d = [...eslesen.keys()]
        .map((id) => grupOnbellek.get(id))
        .filter(Boolean)
        .map((g) => ({ kod: g.kod, baslik: g.baslik, eslesme: eslesen.get(g.id).eslesme, tani_eslesen: tanilar.filter((t) => S.icdKapsar(g, t)) }));
      return { ek4d, ek4f: kuralEslesen(anahtar, ek4f).map((k) => ({ grup: k.grup, no: k.no, baslik: k.baslik, metin: k.metin })) };
    }
  };
}

module.exports = { gruplariGetir, ek4dEslesen, kuralEslesen, sutHazirla };
