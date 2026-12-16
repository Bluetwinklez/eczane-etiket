const express = require('express');
const { db } = require('../db');
const { subeErisimi } = require('../subeErisim');
const { sqlYerelGun, yerelGun } = require('../zaman');
const { sendCsv, sendPdf } = require('../export');

const router = express.Router();
const KALEMLER = { majistral_tutar: 'Majistral', muayene_ucreti: 'Muayene ücreti', kamu_fiyat_farki: 'Kamu fiyat farkı' };
const kurus = (t) => Math.round(t * 100);
const EN_YUKSEK_TAHSILAT = 1e9;

router.param('donem', (req, res, next, donem) => {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(donem) || donem > yerelGun().slice(0, 7)) return res.status(400).json({ error: 'Geçerli bir dönem seçin' });
  const sube = req.query.sube_id === undefined ? req.user.sube_id : Number(req.query.sube_id);
  if (!Number.isSafeInteger(sube) || !subeErisimi(req, { sube_id: sube }) || !db.prepare('SELECT 1 FROM subeler WHERE id = ?').get(sube)) {
    return res.status(404).json({ error: 'Şube bulunamadı' });
  }
  req.maliSube = sube;
  next();
});

function donemiGetir(sube, donem) {
  const receteler = db.prepare(`SELECT sat.id AS satis_id, m.id AS medula_id,
      m.majistral_tutar, m.muayene_ucreti, m.kamu_fiyat_farki, m.alim_tarihi
    FROM medula_receteler m LEFT JOIN satislar sat ON sat.id = m.satis_id AND sat.sube_id = m.sube_id
    WHERE m.sube_id = ? AND m.silindi = 0 AND substr(m.alim_tarihi, 1, 7) = ?
    UNION ALL
    SELECT sat.id, NULL, NULL, NULL, NULL, ${sqlYerelGun('sat.tarih')}
    FROM satislar sat WHERE sat.sube_id = ? AND (sat.sgk_recete = 1 OR sat.odeme_tipi = 'sgk')
      AND substr(${sqlYerelGun('sat.tarih')}, 1, 7) = ?
      AND NOT EXISTS (SELECT 1 FROM medula_receteler m WHERE m.sube_id = sat.sube_id
        AND (m.satis_id = sat.id OR m.recete_no = sat.recete_no))`).all(sube, donem, sube, donem);
  const fiyatFarki = db.prepare(`SELECT CASE WHEN COUNT(*) = COUNT(kamu_fiyati) AND COUNT(*) > 0
    THEN SUM(ROUND(MAX(0, birim_fiyat - kamu_fiyati) * adet * 100)) END AS fark_kurus
    FROM satis_kalemleri WHERE satis_id = ?`);
  const alinmis = new Map(db.prepare('SELECT kalem, tutar FROM sgk_mali_tahsilatlar WHERE sube_id = ? AND donem = ?')
    .all(sube, donem).map((r) => [r.kalem, r.tutar]));
  const ozet = Object.entries(KALEMLER).map(([kod, ad]) => {
    let eksik = 0;
    let tahmini = 0;
    let toplam = 0;
    for (const r of receteler) {
      const resmi = r[kod];
      if (resmi != null) {
        toplam += kurus(resmi);
        continue;
      }
      const beklenen = kod === 'kamu_fiyat_farki' && r.satis_id ? fiyatFarki.get(r.satis_id).fark_kurus : null;
      if (beklenen == null) eksik++;
      else {
        toplam += beklenen;
        tahmini++;
      }
    }
    const alinan = alinmis.get(kod) ?? null;
    const beklenen = eksik === receteler.length ? null : toplam / 100;
    return { kod, ad, beklenen, alinan, eksik, tahmini, fark: alinan !== null && beklenen !== null ? (kurus(alinan) - toplam) / 100 : null };
  });
  return { donem, recete_sayisi: receteler.length, ozet };
}

router.get('/:donem', (req, res) => {
  const v = donemiGetir(req.maliSube, req.params.donem);
  const format = req.query.format;
  if (!format) return res.json(v);
  if (!['csv', 'pdf'].includes(format)) return res.status(400).json({ error: 'Çıktı biçimi PDF veya CSV olmalı' });
  const sutunlar = [
    { alan: 'ad', baslik: 'Kalem' }, { alan: 'beklenen', baslik: 'Beklenen (TL)' }, { alan: 'alinan', baslik: 'Alınan (TL)' },
    { alan: 'fark', baslik: 'Fark (TL)' }, { alan: 'eksik', baslik: 'Verisi eksik reçete' }, { alan: 'tahmini', baslik: 'Tahmini reçete' }
  ];
  const ad = 'sgk-mali-kalemler-' + v.donem;
  return format === 'csv' ? sendCsv(res, ad + '.csv', v.ozet, sutunlar) : sendPdf(res, ad + '.pdf', 'SGK Mali Kalemler · ' + v.donem, v.ozet, sutunlar);
});

router.put('/:donem/tahsilat', (req, res) => {
  const { kalem, tutar } = req.body;
  if (!Object.hasOwn(KALEMLER, kalem)) return res.status(400).json({ error: 'Geçersiz mali kalem' });
  if (tutar === null) db.prepare('DELETE FROM sgk_mali_tahsilatlar WHERE sube_id = ? AND donem = ? AND kalem = ?')
    .run(req.maliSube, req.params.donem, kalem);
  else {
    // Yalnizca sayi ya da sayi yazisi: [5] ve true gibi degerler tutar sayilmaz; ust sinir 1 milyar TL
    const sayiMi = typeof tutar === 'number' || (typeof tutar === 'string' && tutar.trim() !== '');
    const miktar = sayiMi ? kurus(Number(tutar)) : NaN;
    if (!Number.isSafeInteger(miktar) || miktar < 0 || miktar > EN_YUKSEK_TAHSILAT * 100) return res.status(400).json({ error: 'Geçerli bir tahsilat tutarı girin' });
    db.prepare(`INSERT INTO sgk_mali_tahsilatlar (sube_id, donem, kalem, tutar, kullanici_id)
      VALUES (?, ?, ?, ?, ?) ON CONFLICT(sube_id, donem, kalem) DO UPDATE SET
        tutar = excluded.tutar, kullanici_id = excluded.kullanici_id, tarih = datetime('now')`)
      .run(req.maliSube, req.params.donem, kalem, miktar / 100, req.user.id);
  }
  res.json(donemiGetir(req.maliSube, req.params.donem));
});

module.exports = router;
