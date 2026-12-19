const { db } = require('./db');
const { subeErisimi } = require('./subeErisim');
const { sqlYerelGun, yerelGun } = require('./zaman');
const { sendCsv, sendPdf } = require('./export');

const YONTEMLER = { son_alis: 'Son alış', agirlikli_ortalama: 'Alış miktarı ağırlıklı ortalama' };
const SUTUNLAR = [
  { alan: 'urun', baslik: 'Ürün' },
  { alan: 'barkod', baslik: 'Barkod' },
  { alan: 'stok', baslik: 'Stok adedi' },
  { alan: 'birim_maliyet', baslik: 'Birim maliyet (TL)' },
  { alan: 'toplam_deger', baslik: 'Toplam değer (TL)' },
  { alan: 'maliyet_dayanagi', baslik: 'Maliyet dayanağı' },
  { alan: 'stok_dayanagi', baslik: 'Stok dayanağı' }
];
const yuvarla = (n) => Math.round(n * 100) / 100;

function envanter(req, res) {
  const { tarih, yontem = 'son_alis', format = 'json' } = req.query;
  const iso = typeof tarih === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(tarih) ? new Date(tarih + 'T00:00:00Z') : null;
  if (!iso || Number.isNaN(iso.getTime()) || iso.toISOString().slice(0, 10) !== tarih || tarih > yerelGun()) {
    return res.status(400).json({ error: 'Envanter için geçmiş veya bugünkü geçerli bir tarih seçin' });
  }
  if (!Object.hasOwn(YONTEMLER, yontem) || !['json', 'csv', 'pdf'].includes(format)) {
    return res.status(400).json({ error: 'Geçersiz envanter yöntemi veya çıktı biçimi' });
  }
  const sube = req.query.sube_id === undefined ? req.user.sube_id : Number(req.query.sube_id);
  if (!Number.isSafeInteger(sube) || sube < 1 || !subeErisimi(req, { sube_id: sube }) ||
      !db.prepare('SELECT 1 FROM subeler WHERE id = ?').get(sube)) {
    return res.status(404).json({ error: 'Şube bulunamadı' });
  }

  const hareketGunu = sqlYerelGun('h.tarih');
  const faturaGunu = `COALESCE(m.fatura_tarihi, ${sqlYerelGun('m.tarih')})`;
  const hareketler = db.prepare(`WITH hareket AS (
    SELECT h.ilac_id,
      SUM(CASE WHEN h.tip = 'giris' THEN h.adet ELSE -h.adet END) AS net,
      SUM(CASE WHEN ${hareketGunu} > ? THEN CASE WHEN h.tip = 'giris' THEN h.adet ELSE -h.adet END ELSE 0 END) AS sonraki
    FROM stok_hareketleri h WHERE h.sube_id = ? GROUP BY h.ilac_id
  ), alis AS (
    SELECT k.ilac_id, k.birim_maliyet, k.adet + k.mf AS adet, k.alis_fiyati * k.adet AS maliyet, ${faturaGunu} AS gun, k.id
    FROM mal_kabul_kalemleri k JOIN mal_kabulleri m ON m.id = k.mal_kabul_id
    WHERE m.sube_id = ? AND m.geri_alma_tarihi IS NULL AND ${faturaGunu} <= ? AND k.adet > 0 AND k.birim_maliyet > 0
  ), sirali AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY ilac_id ORDER BY gun DESC, id DESC) AS sira FROM alis
  ), maliyet AS (
    SELECT ilac_id, MAX(CASE WHEN sira = 1 THEN birim_maliyet END) AS son_alis,
      SUM(maliyet) / NULLIF(SUM(adet), 0) AS agirlikli_ortalama
    FROM sirali GROUP BY ilac_id
  )
  SELECT i.ad AS urun, i.barkod, i.alis_fiyati,
    COALESCE(st.stok, 0) - COALESCE(h.sonraki, 0) AS stok,
    COALESCE(st.stok, 0) - COALESCE(h.net, 0) AS kayitsiz_bakiye,
    m.son_alis, m.agirlikli_ortalama
  FROM ilaclar i LEFT JOIN ilac_stok st ON st.ilac_id = i.id AND st.sube_id = ?
    LEFT JOIN hareket h ON h.ilac_id = i.id LEFT JOIN maliyet m ON m.ilac_id = i.id
  WHERE (COALESCE(st.stok, 0) - COALESCE(h.sonraki, 0)) <> 0
  ORDER BY i.ad, i.id`).all(tarih, sube, sube, tarih, sube);

  const rows = hareketler.map((r) => {
    const maliyet = r[yontem];
    const birim = maliyet ?? (r.alis_fiyati > 0 ? r.alis_fiyati : null);
    return {
      urun: r.urun, barkod: r.barkod, stok: r.stok, birim_maliyet: birim === null ? null : yuvarla(birim),
      toplam_deger: birim === null || r.stok < 0 ? null : yuvarla(birim * r.stok),
      maliyet_dayanagi: maliyet !== null ? YONTEMLER[yontem] : birim === null ? 'Maliyet dayanağı yok' : 'Maliyet dayanağı yok · ürün kartı tahmini',
      stok_dayanagi: r.stok < 0 ? 'Negatif stok · hareketleri inceleyin' : r.kayitsiz_bakiye ? 'Açılış bakiyesi veya eksik hareket · tahmini' : 'Kayıtlı hareketler'
    };
  });
  const ad = 'envanter-' + tarih;
  if (format === 'csv') {
    const metin = (v) => /^[\s]*[=+@-]/.test(v || '') ? "'" + v : v;
    const tutar = (v) => (v == null ? '' : (Object.is(yuvarla(v), -0) ? 0 : yuvarla(v)).toFixed(2).replace('.', ','));
    return sendCsv(
      res,
      ad + '.csv',
      rows.map((r) => ({
        ...r,
        urun: metin(r.urun),
        barkod: metin(r.barkod),
        birim_maliyet: tutar(r.birim_maliyet),
        toplam_deger: tutar(r.toplam_deger)
      })),
      SUTUNLAR
    );
  }
  if (format === 'pdf') return sendPdf(res, ad + '.pdf', 'Tarihli Envanter · ' + tarih, rows, SUTUNLAR);
  res.json(rows);
}

module.exports = envanter;
