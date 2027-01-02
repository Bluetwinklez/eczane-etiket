// Güncel PSF'ler: eczanenin yüklediği fiyat listesi ve stoğa alınan faturalarda yazan PSF. Fiyat uydurulmaz, hesaplanmaz.
const { db, ayarOku } = require('./db');

const sade = (b) => String(b ?? '').replace(/\D/g, '').replace(/^0(?=\d{13}$)/, '');
const oku = (barkod) => db.prepare('SELECT psf, tarih FROM liste_fiyatlari WHERE barkod = ?').get(sade(barkod)) || null;

// Faturalardan öğrenilen birkaç fiyat liste sayılmaz; eski sürümde yüklenen listenin ayarı yoktur, sayısından anlaşılır
const LISTE_ESIGI = 500;
const listeYuklu = () => Boolean(ayarOku('fiyat_listesi_yuklenme'))
  || db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM liste_fiyatlari LIMIT ?)').get(LISTE_ESIGI).n >= LISTE_ESIGI;

// Stoğa alınan faturadaki PSF, o günkü etiket fiyatıdır. Daha yeni tarihli fiyatın üstüne yazılmaz.
function faturadanOgren(faturaId) {
  const f = db.prepare('SELECT tarih, para_birimi FROM faturalar WHERE id = ?').get(faturaId);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f?.tarih || '') || f.para_birimi !== 'TRY') return 0;
  const yaz = db.prepare(`INSERT INTO liste_fiyatlari (barkod, psf, tarih) VALUES (?, ?, ?)
    ON CONFLICT(barkod) DO UPDATE SET psf = excluded.psf, tarih = excluded.tarih WHERE excluded.tarih >= liste_fiyatlari.tarih`);
  const { koliTuru } = require('./koliCarpani');
  let n = 0;
  for (const k of db.prepare(`SELECT k.psf, k.birim, i.barkod FROM fatura_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id
    WHERE k.fatura_id = ? AND k.psf > 0 AND k.psf <= 1e7 ORDER BY k.sira`).all(faturaId)) {
    const barkod = sade(k.barkod);
    if (/^\d{8,14}$/.test(barkod) && !koliTuru(k.birim)) n += Number(yaz.run(barkod, k.psf, f.tarih).changes);
  }
  return n;
}

module.exports = { oku, listeYuklu, faturadanOgren };
