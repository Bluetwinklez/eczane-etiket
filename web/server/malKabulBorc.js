// Faturalı mal kabulün tedarikçi borcu. Mal kabul kaydederken ve tedarikçisi sonradan seçilen stok girişinde aynı kayıt yazılır.
const { db } = require('./db');
const { yerelGun, gecerliGun } = require('./zaman');
const { TERSLENMEMIS } = require('./faturaHareketi');

// Çağıran açık bir işlem (BEGIN) içinde çağırmalıdır.
function kabulBorcuYaz({ kabulId, faturaId = null, tedarikciId, subeId, kullaniciId, tutar, belgeNo, belgeTarihi, faturaVadesi, anahtar }) {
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
  require('./odemeSekliServis').pesinOdemeYaz({ hareketId, faturaId, subeId, kullaniciId });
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
function yazilmayanBorcuYaz({ fatura, tedarikciId, subeId, kullaniciId }) {
  const kabuller = borcsuzKabuller(fatura.id, subeId);
  const hareketler = [];
  for (const k of kabuller) {
    db.prepare('UPDATE mal_kabulleri SET tedarikci_id = ? WHERE id = ? AND sube_id = ?').run(tedarikciId, k.id, subeId);
    const id = kabulBorcuYaz({
      kabulId: k.id, faturaId: fatura.id, tedarikciId, subeId, kullaniciId, tutar: k.toplam_tutar,
      belgeNo: k.fatura_no, belgeTarihi: k.fatura_tarihi,
      faturaVadesi: gecerliGun(fatura.vade_tarihi) && !fatura.vade_hesaplanan ? fatura.vade_tarihi : null, anahtar: k.belge_anahtari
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
    .sort((a, b) => String(a.tarih || '').localeCompare(String(b.tarih || '')) || a.id - b.id);
}

module.exports = { borcuYazilmayanFaturalar, kabulBorcuYaz, yazilmayanBorc, yazilmayanBorcuYaz, borcuYazilmayanFaturaSayisi };
