// Satış kaleminin birim maliyeti. Ürün kartında alış fiyatı varsa o yazılır (değişmez). Otomatik stok girişi kart fiyatını
// bilerek güncellemez; kart boşken maliyet, stoktan düşülen partilerin mal kabul maliyetinden gelir.
const { db } = require('./db');

// Partinin geri alınmamış son mal kabulündeki birim maliyet. Kart fiyatıyla aynı esastadır: faturada KDV dahil ve mal
// fazlasına bölünmüş (mal kabul, karta da bu değeri yazar). Bedelsiz girişin 0'ı bilinen maliyeti silmez.
function partiMaliyeti(ilacId, partiId) {
  return db.prepare(`SELECT k.birim_maliyet FROM mal_kabul_kalemleri k JOIN mal_kabulleri m ON m.id = k.mal_kabul_id
    WHERE k.ilac_id = ? AND k.parti_id = ? AND k.birim_maliyet > 0 AND m.geri_alma_tarihi IS NULL
    ORDER BY k.mal_kabul_id DESC, k.id DESC LIMIT 1`).get(ilacId, partiId)?.birim_maliyet ?? null;
}

// dagilim: satışın düşülen partileri [{ parti_id, adet }]. Bir kutunun bile maliyeti bilinmiyorsa 0 döner: eksik toplam,
// bilinen maliyet gibi görünmesin.
function satisMaliyeti(ilac, adet, dagilim) {
  if (Number(ilac.alis_fiyati) > 0) return ilac.alis_fiyati;
  let toplam = 0;
  let bilinen = 0;
  for (const d of dagilim) {
    const birim = partiMaliyeti(ilac.id, d.parti_id);
    if (birim === null) return 0;
    toplam += birim * d.adet;
    bilinen += d.adet;
  }
  // Kuruşun altı saklanır: 12,50 + 13,00 + 13,00 = 38,50'nin üçte biri kuruşa yuvarlanırsa toplam şaşar
  return bilinen > 0 && bilinen === adet ? Math.round((toplam / adet) * 10000) / 10000 : 0;
}

// Kalem kart fiyatıyla yazılmıştır; kart boşsa partiler belli olunca maliyeti tamamlar
function maliyetiTamamla(kalemId, ilac, adet, dagilim) {
  if (Number(ilac.alis_fiyati) > 0) return;
  const maliyet = satisMaliyeti(ilac, adet, dagilim);
  if (maliyet > 0) db.prepare('UPDATE satis_kalemleri SET alis_fiyati = ? WHERE id = ?').run(maliyet, kalemId);
}

module.exports = { maliyetiTamamla };
