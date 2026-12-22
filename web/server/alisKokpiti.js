const { db } = require('./db');
const { yerelGun, sqlYerelGun } = require('./zaman');
const { kontrolListesi } = require('./faturaKontrol');
const { faturaTedarikcisi } = require('./tedarikKampanyasi');

// Yalnızca bir sayfalık belge ve bu belgelere bağlı satırlar okunur.
function kokpitListesi(subeId, once = null) {
  const bugun = yerelGun();
  const faturalar = db.prepare(`SELECT f.* FROM faturalar f
    WHERE f.sube_id = ? AND f.iptal_tarihi IS NULL AND COALESCE(f.belge_turu, f.belge_tipi, 'alis') = 'alis'
      AND (f.tarih = ? OR ${sqlYerelGun('f.olusturma')} = ? OR f.mal_kabul_id IS NULL)
      AND (? IS NULL OR f.id < ?) ORDER BY f.id DESC LIMIT 21`)
    .all(subeId, bugun, bugun, once, once);
  const devam = faturalar.length > 20;
  const kayitlar = faturalar.slice(0, 20).map((f) => {
    const kalemler = db.prepare(`SELECT k.* FROM fatura_kalemleri k
      JOIN faturalar f ON f.id = k.fatura_id WHERE f.id = ? AND f.sube_id = ? ORDER BY k.sira, k.id`).all(f.id, subeId);
    const maddeler = kontrolListesi(f, kalemler);
    const onay = f.onay_kontrol ? JSON.parse(f.onay_kontrol) : null;
    const sayilan = db.prepare(`SELECT COUNT(*) AS adet FROM karekod_hareketleri h
      JOIN mal_kabulleri m ON m.id = h.mal_kabul_id AND m.sube_id = h.sube_id
      WHERE h.sube_id = ? AND m.sube_id = ? AND m.geri_alma_tarihi IS NULL
        AND (m.fatura_id = ? OR m.id = ?) AND h.tip = 'giris'`).get(subeId, subeId, f.id, f.mal_kabul_id).adet;
    return {
      id: f.id, fatura_no: f.fatura_no, tedarikci_ad: f.tedarikci_ad, tarih: f.tarih, durum: f.durum,
      mal_kabul_id: f.mal_kabul_id,
      tedarikci_id: faturaTedarikcisi(f)?.id ?? null,
      kontrol: { tamam: maddeler.filter((m) => !m.sorun || onay?.isaretlenen?.includes(m.kod)).length, toplam: maddeler.length },
      sayim: { tamam: sayilan, toplam: kalemler.reduce((s, k) => s + (Number(k.miktar || 0) + Number(k.mf || 0)) * (k.birim_carpani || 1), 0) }
    };
  });
  return { bugun, kayitlar, sonraki: devam ? kayitlar.at(-1).id : null };
}

module.exports = { kokpitListesi };
