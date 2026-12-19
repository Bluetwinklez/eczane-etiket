const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');

const router = express.Router();

// Ad, adres ve telefon: metin olmali, makul uzunlukta (nesne gelirse 500 degil 400; dev metin kaydi sisirmesin)
function alanHatasi({ ad, adres, telefon }) {
  if (typeof ad !== 'string' || !ad.trim()) return 'Şube adı zorunludur';
  if (ad.trim().length > 100) return 'Şube adı en fazla 100 karakter olabilir';
  for (const [deger, adi, sinir] of [[adres, 'Adres', 300], [telefon, 'Telefon', 30]]) {
    if (deger != null && deger !== '' && (typeof deger !== 'string' || deger.length > sinir)) return `${adi} en fazla ${sinir} karakterlik metin olmalı`;
  }
  return null;
}
const metinVeyaNull = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

router.get('/', (req, res) => {
  res.json(db.prepare('SELECT * FROM subeler ORDER BY ad').all());
});

router.get('/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM subeler WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Şube bulunamadı' });
  res.json(row);
});

router.post('/', requireRole('admin'), (req, res) => {
  const hata = alanHatasi(req.body);
  if (hata) return res.status(400).json({ error: hata });

  // Tek islem: binlerce urunun stok satiri hizli yazilir, yarida kalirsa yarim sube olusmaz
  db.exec('BEGIN IMMEDIATE');
  let id;
  try {
    id = Number(
      db.prepare('INSERT INTO subeler (ad, adres, telefon) VALUES (?, ?, ?)').run(req.body.ad.trim(), metinVeyaNull(req.body.adres), metinVeyaNull(req.body.telefon))
        .lastInsertRowid
    );
    db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) SELECT id, ?, 0 FROM ilaclar').run(id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.status(201).json(db.prepare('SELECT * FROM subeler WHERE id = ?').get(id));
});

router.put('/:id', requireRole('admin'), (req, res) => {
  const existing = db.prepare('SELECT * FROM subeler WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Şube bulunamadı' });

  const hata = alanHatasi(req.body);
  if (hata) return res.status(400).json({ error: hata });

  db.prepare('UPDATE subeler SET ad=?, adres=?, telefon=? WHERE id=?').run(
    req.body.ad.trim(),
    metinVeyaNull(req.body.adres),
    metinVeyaNull(req.body.telefon),
    existing.id
  );
  res.json(db.prepare('SELECT * FROM subeler WHERE id = ?').get(req.params.id));
});

router.delete('/:id', requireRole('admin'), (req, res) => {
  const existing = db.prepare('SELECT * FROM subeler WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Şube bulunamadı' });
  // Stok ve kullanici kayitlari sube silinince sessizce yok olur/subesiz kalir; once bosaltilmali
  const kullanici = db.prepare('SELECT COUNT(*) AS n FROM kullanicilar WHERE sube_id = ?').get(existing.id).n;
  if (kullanici) return res.status(409).json({ error: `Bu şubede ${kullanici} kullanıcı var. Önce kullanıcıları başka şubeye taşıyın veya silin.` });
  // Eksi stoklu bir urun, baska urunun stogunu toplamda sifirlamasin
  const stok = db.prepare('SELECT COALESCE(SUM(CASE WHEN stok > 0 THEN stok ELSE 0 END), 0) AS n FROM ilac_stok WHERE sube_id = ?').get(existing.id).n;
  if (stok > 0) return res.status(409).json({ error: `Bu şubede ${stok} adet stok var. Önce stoğu başka şubeye aktarın.` });
  try {
    db.prepare('DELETE FROM subeler WHERE id = ?').run(req.params.id);
    res.status(204).end();
  } catch {
    res.status(409).json({ error: 'Bu şubeye ait satış veya kullanıcı kayıtları olduğu için silinemedi' });
  }
});

module.exports = router;
