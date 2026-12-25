// Faturalı mal kabulün tedarikçi borcu. Mal kabul kaydederken ve tedarikçisi sonradan seçilen stok girişinde aynı kayıt yazılır.
const { db } = require('./db');
const { yerelGun, gecerliGun } = require('./zaman');
const { TERSLENMEMIS } = require('./faturaHareketi');
const FT = require('./faturaTedarikcisi');

// Çağıran açık bir işlem (BEGIN) içinde çağırmalıdır.
function kabulBorcuYaz({ kabulId, faturaId = null, tedarikciId, subeId, kullaniciId, tutar, belgeNo, belgeTarihi, faturaVadesi, anahtar, pesinKaynak = null }) {
  if (!db.isTransaction) throw new Error('Tedarikçi borcu için açık işlem gerekli');
  const tedarikci = tedarikciId ? db.prepare('SELECT id, vade_gun, varsayilan_odeme_sekli, haftalik_odeme_gunu FROM tedarikciler WHERE id = ?').get(tedarikciId) : null;
  if (!tedarikci || !(tutar > 0)) return null;
  const cariTarihi = belgeTarihi || yerelGun();
  // Vade: faturada yazan vade, yoksa fatura tarihi + tedarikci vade gunu
  const vade = faturaVadesi || require('./odemeSekli').tedarikciVadesi(cariTarihi, tedarikci, 30);
  const hareketId = Number(db.prepare(
    `INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, vade_tarihi, aciklama, mal_kabul_id, kullanici_id, belge_anahtari)
     VALUES (?, ?, 'fatura', ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(tedarikci.id, subeId, tutar, belgeNo, cariTarihi, vade, `Mal kabul #${kabulId}`, kabulId, kullaniciId, anahtar).lastInsertRowid);
  if (!faturaId) return hareketId;
  // Vadesi belirsiz faturada cariye yazılan varsayılan vade faturada da görünsün (ödeme şekli değişmez)
  if (!faturaVadesi) db.prepare("UPDATE faturalar SET vade_tarihi = ?, vade_hesaplanan = 1 WHERE id = ? AND sube_id = ? AND (vade_tarihi IS NULL OR vade_tarihi = '')").run(vade, faturaId, subeId);
  // Fatura, bağlı cari hareketi bilsin (ters işlem ve geri alma bu kayıt üzerinden yürür)
  db.prepare(`UPDATE faturalar SET tedarikci_hareket_id = ?, ters_islem_hareket_id = NULL WHERE id = ? AND sube_id = ?
    AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri h WHERE h.id = faturalar.tedarikci_hareket_id AND ${TERSLENMEMIS})`).run(hareketId, faturaId, subeId);
  // Peşin fatura: borçla birlikte aynı tutarda ödeme hareketi (bakiye etkisi sıfır, tek sefer)
  require('./odemeSekliServis').pesinOdemeYaz({ hareketId, faturaId, subeId, kullaniciId, kaynak: pesinKaynak });
  return hareketId;
}

// Tedarikçisi bilinmediği için borcu yazılmadan stoğa giren teslimler
const BORCSUZ_KABUL_SQL = `mk.tedarikci_id IS NULL AND mk.fatura_id IS NOT NULL AND mk.toplam_tutar > 0 AND mk.geri_alma_tarihi IS NULL
  AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri h WHERE h.sube_id = mk.sube_id AND h.mal_kabul_id = mk.id)`;
const borcsuzKabuller = (faturaId, subeId) => db.prepare(`SELECT mk.* FROM mal_kabulleri mk
  WHERE mk.sube_id = ? AND mk.fatura_id = ? AND ${BORCSUZ_KABUL_SQL} ORDER BY mk.id`).all(subeId, faturaId);
const toplamTutar = (kabuller) => kabuller.reduce((t, k) => t + Math.round(k.toplam_tutar * 100), 0) / 100;
const yazilmayanBorc = (faturaId, subeId) => toplamTutar(borcsuzKabuller(faturaId, subeId));
const borcuYazilmayanFaturaSayisi = (subeId) => borcuYazilmayanFaturalar(subeId).length;

// Seçilen tedarikçiye, stoğa girmiş ama borcu yazılmamış teslimlerin borcunu yazar.
function yazilmayanBorcuYaz({ fatura, tedarikciId, subeId, kullaniciId, pesinKaynak = null }) {
  const kabuller = borcsuzKabuller(fatura.id, subeId);
  const hareketler = [];
  for (const k of kabuller) {
    db.prepare('UPDATE mal_kabulleri SET tedarikci_id = ? WHERE id = ? AND sube_id = ?').run(tedarikciId, k.id, subeId);
    const id = kabulBorcuYaz({
      kabulId: k.id, faturaId: fatura.id, tedarikciId, subeId, kullaniciId, tutar: k.toplam_tutar,
      belgeNo: k.fatura_no, belgeTarihi: k.fatura_tarihi,
      faturaVadesi: gecerliGun(fatura.vade_tarihi) && !fatura.vade_hesaplanan ? fatura.vade_tarihi : null, anahtar: k.belge_anahtari, pesinKaynak
    });
    if (id) hareketler.push(id);
  }
  return { hareketler, tutar: toplamTutar(kabuller) };
}

// Eski kayıtlar için liste: stoğa girmiş, borcu hiçbir hesaba yazılmamış faturalar
function borcuYazilmayanFaturalar(subeId) {
  const idler = db.prepare(`SELECT DISTINCT mk.fatura_id AS id FROM mal_kabulleri mk JOIN faturalar f ON f.id = mk.fatura_id AND f.sube_id = mk.sube_id
    WHERE mk.sube_id = ? AND f.iptal_tarihi IS NULL AND ${BORCSUZ_KABUL_SQL}`).all(subeId);
  const getir = db.prepare('SELECT id, revizyon, fatura_no, tedarikci_ad, tarih FROM faturalar WHERE id = ? AND sube_id = ?');
  return idler.map(({ id }) => ({ ...getir.get(id, subeId), tutar: yazilmayanBorc(id, subeId) }))
    .concat(borcsuzArsivsizKabuller(subeId).map((k) => ({
      id: null, mal_kabul_id: k.id, fatura_no: k.fatura_no, tedarikci_ad: null, tarih: k.fatura_tarihi, tutar: k.toplam_tutar
    })))
    .sort((a, b) => String(a.tarih || '').localeCompare(String(b.tarih || '')) || (a.id ?? a.mal_kabul_id) - (b.id ?? b.mal_kabul_id));
}

// Mal Kabul ekranına yüklenip arşivde kaydı olmadan stoğa giren e-Faturalar. "belge:" anahtarı yalnız vergi numarası okunan belgede
// oluşur; tedarikçisiz elle girilen malda yoktur. Borcu cariye elle yazılmışsa (aynı belge no ve tutar) listelenmez.
function borcsuzArsivsizKabuller(subeId, kabulId = null) {
  return db.prepare(`SELECT mk.* FROM mal_kabulleri mk
    WHERE mk.sube_id = ? AND (? IS NULL OR mk.id = ?) AND mk.tedarikci_id IS NULL AND mk.fatura_id IS NULL AND mk.toplam_tutar > 0
      AND mk.geri_alma_tarihi IS NULL AND mk.belge_anahtari LIKE 'belge:%'
      AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri h WHERE h.sube_id = mk.sube_id AND (h.mal_kabul_id = mk.id
        OR (h.tip = 'fatura' AND h.belge_no = mk.fatura_no AND ABS(h.tutar - mk.toplam_tutar) < 0.005 AND ${TERSLENMEMIS})))
    ORDER BY mk.id`).all(subeId, kabulId, kabulId);
}

// Arşivsiz kabulün borcunu seçilen tedarikçiye bir kez yazar. Satıcı saklanmadığı için tahmin edilmez, hep sorulur.
// Açık işlem içinde çağrılır; kod 201 değilse çağıran geri alır.
function arsivsizBorcuYaz({ kabulId, secim, subeId, kullaniciId }) {
  if (!db.isTransaction) throw new Error('Tedarikçi borcu için açık işlem gerekli');
  const [k] = borcsuzArsivsizKabuller(subeId, kabulId);
  if (!k) {
    return db.prepare('SELECT 1 FROM mal_kabulleri WHERE id = ? AND sube_id = ?').get(kabulId, subeId)
      ? { kod: 409, veri: { error: 'Bu mal kabulün yazılacak borcu yok', kod: 'zaten_islendi' } }
      : { kod: 404, veri: { error: 'Mal kabul bulunamadı' } };
  }
  const belge = { tedarikci_ad: null, tedarikci_vkn: null, toplam: k.toplam_tutar };
  if (secim == null) return { kod: 409, veri: FT.secimIste(belge) };
  const secilen = FT.secimUygula(secim, belge);
  if (secilen.hata) return { kod: secilen.durum, veri: secilen.hata };
  if (db.prepare(`SELECT 1 FROM tedarikci_hareketleri h WHERE h.sube_id = ? AND h.tedarikci_id = ? AND h.tip = 'fatura'
    AND h.belge_no = ? AND ${TERSLENMEMIS}`).get(subeId, secilen.id, k.fatura_no)) {
    return { kod: 409, veri: { error: 'Bu tedarikçinin hesabında aynı fatura numarasıyla borç zaten var; ikinci kez yazılmadı.', kod: 'zaten_islendi' } };
  }
  db.prepare('UPDATE mal_kabulleri SET tedarikci_id = ? WHERE id = ? AND sube_id = ?').run(secilen.id, k.id, subeId);
  const hareketId = kabulBorcuYaz({ kabulId: k.id, tedarikciId: secilen.id, subeId, kullaniciId, tutar: k.toplam_tutar,
    belgeNo: k.fatura_no, belgeTarihi: k.fatura_tarihi, anahtar: k.belge_anahtari });
  return { kod: 201, veri: { hareket_id: hareketId, mal_kabul_id: k.id, tutar: k.toplam_tutar,
    tedarikci: { ...db.prepare('SELECT id, firma_adi FROM tedarikciler WHERE id = ?').get(secilen.id) } } };
}

module.exports = { arsivsizBorcuYaz, borcuYazilmayanFaturalar, kabulBorcuYaz, yazilmayanBorc, yazilmayanBorcuYaz, borcuYazilmayanFaturaSayisi };
