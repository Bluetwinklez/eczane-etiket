// Katalogdaki alış fiyatı stok girişinden yazılırken uyulan kurallar: tutarı sıfır ya da eksik satır fiyatı değiştirmez,
// yarısından fazla düşüş kullanıcıya sorulur, değişen her fiyat eski → yeni olarak döner.
const { db } = require('./db');
const { kurus, para, bolYuvarla, satirMaliyeti } = require('./faturaMaliyet');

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

// Hassas birim fiyatı önce satır tutarına, ardından MF dahil birim maliyete çevir.
const satirKurusu = (fiyat, adet) => kurus(satirMaliyeti({ miktar: adet, birim_fiyat: fiyat }).tutar);

// Faturanın geçerli mal kabullerinden ürün başına MF dahil birim alış fiyatı (ilac_id → TL)
function teslimFiyatlari(faturaId, subeId) {
  const maliyetler = new Map();
  for (const k of db.prepare(`SELECT k.ilac_id, k.adet, k.mf, k.alis_fiyati
    FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
    WHERE mk.sube_id = ? AND mk.fatura_id = ? AND mk.geri_alma_tarihi IS NULL`).all(subeId, faturaId)) {
    const m = maliyetler.get(k.ilac_id) || { ucretli: 0, gelen: 0, tutar: 0n };
    m.ucretli += k.adet;
    m.gelen += k.adet + k.mf;
    m.tutar += satirKurusu(k.alis_fiyati, k.adet);
    maliyetler.set(k.ilac_id, m);
  }
  return new Map([...maliyetler].filter(([, m]) => m.ucretli).map(([id, m]) => [id, para(bolYuvarla(m.tutar, BigInt(m.gelen)))]));
}

// Otomatik stok girişi alış fiyatını yazmaz; o günkü katalog fiyatı satırda saklanır ki sonradan sorulabilsin.
function bekleyenBirak(kabulId) {
  db.prepare(`UPDATE mal_kabul_kalemleri SET onceki_alis_fiyati = (SELECT alis_fiyati FROM ilaclar WHERE id = ilac_id)
    WHERE mal_kabul_id = ? AND yazilan_alis_fiyati IS NULL`).run(kabulId);
}

// Stoğa girmiş ama katalogdaki alış fiyatı eski kalmış ürünler. Katalog fiyatı o günden sonra değiştiyse
// ya da ürün yeniden geldiyse bu faturanın fiyatı artık önerilmez.
function bekleyenFiyatlar(faturaId, subeId) {
  const satirlar = db.prepare(`SELECT k.ilac_id, i.ad, i.alis_fiyati AS eski, k.onceki_alis_fiyati AS onceki, MAX(k.mal_kabul_id) AS kabul_id
    FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id JOIN ilaclar i ON i.id = k.ilac_id
    WHERE mk.fatura_id = ? AND mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL
      AND k.yazilan_alis_fiyati IS NULL AND k.onceki_alis_fiyati IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM mal_kabul_kalemleri s JOIN mal_kabulleri sm ON sm.id = s.mal_kabul_id
        WHERE s.ilac_id = k.ilac_id AND s.mal_kabul_id > k.mal_kabul_id AND sm.geri_alma_tarihi IS NULL)
    GROUP BY k.ilac_id ORDER BY MIN(k.id)`).all(faturaId, subeId);
  if (!satirlar.length) return [];
  const yeniler = teslimFiyatlari(faturaId, subeId);
  return satirlar
    .filter((s) => kurus(s.eski) === kurus(s.onceki))
    .map((s) => ({ ilac_id: s.ilac_id, ad: s.ad, eski: s.eski, yeni: yeniler.get(s.ilac_id) ?? 0, kabul_id: s.kabul_id }))
    .filter((s) => s.yeni > 0 && kurus(s.eski) !== kurus(s.yeni));
}

// Kullanıcı isteğiyle bekleyen fiyatları kataloğa yazar; stok girişi geri alınırsa eski fiyat da döner. Açık işlem gerekir.
function bekleyenleriYaz(faturaId, subeId, onay) {
  const bekleyen = bekleyenFiyatlar(faturaId, subeId);
  const karar = alisFiyatiKarari(bekleyen, onay);
  if (karar.soru) return karar;
  for (const a of karar.yaz) {
    db.prepare('UPDATE ilaclar SET alis_fiyati = ? WHERE id = ?').run(a.yeni, a.ilac_id);
    db.prepare('UPDATE mal_kabul_kalemleri SET yazilan_alis_fiyati = ? WHERE mal_kabul_id = ? AND ilac_id = ?').run(a.yeni, a.kabul_id, a.ilac_id);
  }
  return { degisen: karar.degisen };
}

module.exports = { alisFiyatiKarari, satirKurusu, teslimFiyatlari, bekleyenBirak, bekleyenFiyatlar, bekleyenleriYaz };
