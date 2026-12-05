const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');

const router = express.Router();

router.get('/', (req, res) => {
  res.json(db.prepare('SELECT * FROM subeler ORDER BY ad').all());
});

router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM subeler WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Şube bulunamadı' });
  res.json(row);
});

router.post('/', requireRole('admin'), (req, res) => {
  const { ad, adres, telefon } = req.body;
  if (typeof ad !== 'string' || !ad.trim()) return res.status(400).json({ error: 'Şube adı zorunludur' });

  const info = db.prepare('INSERT INTO subeler (ad, adres, telefon) VALUES (?, ?, ?)').run(
    ad.trim(),
    adres || null,
    telefon || null
  );

  const ilaclar = db.prepare('SELECT id FROM ilaclar').all();
  const insertStok = db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 0)');
  for (const ilac of ilaclar) {
    insertStok.run(ilac.id, info.lastInsertRowid);
  }

  res.status(201).json(db.prepare('SELECT * FROM subeler WHERE id = ?').get(info.lastInsertRowid));
});

router.put('/:id', requireRole('admin'), (req, res) => {
  const existing = db.prepare('SELECT * FROM subeler WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Şube bulunamadı' });

  const { ad, adres, telefon } = req.body;
  if (typeof ad !== 'string' || !ad.trim()) return res.status(400).json({ error: 'Şube adı zorunludur' });

  db.prepare('UPDATE subeler SET ad=?, adres=?, telefon=? WHERE id=?').run(
    ad.trim(),
    adres || null,
    telefon || null,
    req.params.id
  );
  res.json(db.prepare('SELECT * FROM subeler WHERE id = ?').get(req.params.id));
});

router.delete('/:id', requireRole('admin'), (req, res) => {
  const existing = db.prepare('SELECT * FROM subeler WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Şube bulunamadı' });
  // Stok ve kullanici kayitlari sube silinince sessizce yok olur/subesiz kalir; once bosaltilmali
  const kullanici = db.prepare('SELECT COUNT(*) AS n FROM kullanicilar WHERE sube_id = ?').get(existing.id).n;
  if (kullanici) return res.status(409).json({ error: `Bu şubede ${kullanici} kullanıcı var. Önce kullanıcıları başka şubeye taşıyın veya silin.` });
  const stok = db.prepare('SELECT COALESCE(SUM(stok), 0) AS n FROM ilac_stok WHERE sube_id = ?').get(existing.id).n;
  if (stok > 0) return res.status(409).json({ error: `Bu şubede ${stok} adet stok var. Önce stoğu başka şubeye aktarın.` });
  try {
    db.prepare('DELETE FROM subeler WHERE id = ?').run(req.params.id);
    res.status(204).end();
  } catch {
    res.status(409).json({ error: 'Bu şubeye ait satış veya kullanıcı kayıtları olduğu için silinemedi' });
  }
});

module.exports = router;
