const { yerelGun, gecerliGun } = require('../zaman');
const express = require('express');
const { db } = require('../db');
const { subeErisimi } = require('../subeErisim');

const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const tekMetin = (v) => (typeof v === 'string' ? v.trim() : '');

function resolveSubeId(req, queryValue) {
  if (req.user.rol === 'admin' && queryValue) {
    return queryValue === 'all' ? null : Number(queryValue);
  }
  return req.user.sube_id;
}

const KATEGORILER = ['kira', 'fatura', 'maas', 'vergi', 'tedarik', 'diger'];

router.get('/', (req, res) => {
  const subeId = resolveSubeId(req, tekMetin(req.query.sube_id));
  const baslangic = tekMetin(req.query.baslangic);
  const bitis = tekMetin(req.query.bitis);
  const kategori = tekMetin(req.query.kategori);

  let sql = `
    SELECT g.*, s.ad AS sube_adi
    FROM giderler g
    LEFT JOIN subeler s ON s.id = g.sube_id
    WHERE 1=1
  `;
  const params = [];
  if (subeId) {
    sql += ' AND g.sube_id = ?';
    params.push(subeId);
  }
  if (baslangic) {
    sql += ' AND g.tarih >= ?';
    params.push(baslangic);
  }
  if (bitis) {
    sql += ' AND g.tarih <= ?';
    params.push(bitis);
  }
  if (kategori) {
    sql += ' AND g.kategori = ?';
    params.push(kategori);
  }
  sql += ' ORDER BY g.tarih DESC, g.id DESC LIMIT 500';

  res.json(db.prepare(sql).all(...params));
});

const { kilitliyseReddet } = require('../donemKilidi');

function giderHazirla(subeId, girdi) {
  if (!duzNesneMi(girdi)) {
    return { hata: 'Geçersiz istek gövdesi' };
  }
  const { kategori, aciklama, tutar, tarih } = girdi;
  if (!KATEGORILER.includes(kategori)) {
    return { hata: 'Geçersiz gider kategorisi' };
  }
  if (tarih != null && tarih !== '' && (typeof tarih !== 'string' || !gecerliGun(tarih))) {
    return { hata: 'Tarih YYYY-AA-GG biçiminde, gerçek bir gün olmalı' };
  }
  const tutarGecerli = typeof tutar === 'number' || (typeof tutar === 'string' && tutar.trim() !== '');
  const tutarSayi = tutarGecerli ? Math.round(Number(tutar) * 100) / 100 : NaN;
  if (!Number.isFinite(tutarSayi) || tutarSayi <= 0 || tutarSayi > 1e9) {
    return { hata: 'Geçerli bir tutar girin' };
  }
  if (aciklama != null && (typeof aciklama !== 'string' || aciklama.length > 500)) {
    return { hata: 'Açıklama en fazla 500 karakterlik metin olmalı' };
  }
  return { gider: { sube_id: subeId, kategori, aciklama: aciklama || null, tutar: tutarSayi, tarih: tarih || yerelGun() } };
}

function giderEkle({ sube_id, kategori, aciklama, tutar, tarih }) {
  const info = db
    .prepare('INSERT INTO giderler (sube_id, kategori, aciklama, tutar, tarih) VALUES (?, ?, ?, ?, ?)')
    .run(sube_id, kategori, aciklama, tutar, tarih);
  return db.prepare('SELECT * FROM giderler WHERE id = ?').get(info.lastInsertRowid);
}

router.post('/', (req, res) => {
  const { gider, hata } = giderHazirla(req.user.sube_id, req.body);
  if (hata) return res.status(400).json({ error: hata });
  if (kilitliyseReddet(res, gider.tarih)) return;
  res.status(201).json(giderEkle(gider));
});

router.put('/:id', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const mevcut = db.prepare('SELECT * FROM giderler WHERE id = ?').get(req.params.id);
  if (!subeErisimi(req, mevcut)) return res.status(404).json({ error: 'Gider bulunamadı' });

  const { gider, hata } = giderHazirla(mevcut.sube_id, req.body);
  if (hata) return res.status(400).json({ error: hata });
  const tarih = req.body.tarih || mevcut.tarih;

  if (kilitliyseReddet(res, mevcut.tarih, tarih)) return;
  // Tarih gonderilmediyse ya da bos geldiyse eski tarih korunur (eskiden bos tarih kaydediliyor,
  // gider tarih suzgecli raporlardan dusuyordu)
  db.prepare('UPDATE giderler SET kategori=?, aciklama=?, tutar=?, tarih=? WHERE id=?').run(
    gider.kategori,
    gider.aciklama,
    gider.tutar,
    tarih,
    req.params.id
  );
  res.json(db.prepare('SELECT * FROM giderler WHERE id = ?').get(req.params.id));
});

router.delete('/:id', (req, res) => {
  const mevcut = db.prepare('SELECT * FROM giderler WHERE id = ?').get(req.params.id);
  if (!subeErisimi(req, mevcut)) return res.status(404).json({ error: 'Gider bulunamadı' });
  if (kilitliyseReddet(res, mevcut.tarih)) return;
  db.prepare('DELETE FROM giderler WHERE id = ?').run(req.params.id);
  res.status(204).end();
});

module.exports = router;
module.exports.giderHazirla = giderHazirla;
module.exports.giderEkle = giderEkle;
module.exports.KATEGORILER = KATEGORILER;
