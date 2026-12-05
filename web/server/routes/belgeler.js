const express = require('express');
const { db, ayarYaz } = require('../db');
const { requireRole } = require('../auth');
const { subeErisimi } = require('../subeErisim');
const belge = require('../belgeDosyalari');

const router = express.Router();

function baglanti(req, res, next) {
  const id = Number(req.query.kayit_id);
  const tur = req.query.tur;
  if (!Number.isSafeInteger(id) || id <= 0 || !['recete', 'rapor'].includes(tur)) {
    return res.status(400).json({ error: 'Belgenin bağlı olduğu satış veya raporu seçin' });
  }
  const [tablo, sutun] = tur === 'recete' ? ['satislar', 'satis_id'] : ['hasta_raporlari', 'hasta_rapor_id'];
  const satir = db.prepare(`SELECT id, sube_id FROM ${tablo} WHERE id = ?`).get(id);
  // Eski raporlarda sube bilgisi yoktur (tum subelerde gorunur); onlara da belge eklenebilir
  if (!satir || (satir.sube_id != null && !subeErisimi(req, satir))) return res.status(404).json({ error: 'Satış veya rapor bulunamadı' });
  if (!subeErisimi(req, satir)) return res.status(404).json({ error: 'Satış veya rapor bulunamadı' });
  req.belgeKaydi = { ...satir, sube_id: satir.sube_id ?? req.user.sube_id, sutun, tur };
  next();
}

router.get('/yedek-ayari', requireRole('admin'), (req, res) => res.json({ dahil: belge.yedegeDahilMi() }));
router.put('/yedek-ayari', requireRole('admin'), (req, res) => {
  if (typeof req.body.dahil !== 'boolean') return res.status(400).json({ error: 'Belge yedeği tercihini seçin' });
  ayarYaz(belge.BELGE_AYARI, req.body.dahil ? '1' : '0');
  res.json({ dahil: belge.yedegeDahilMi() });
});

router.get('/', baglanti, (req, res) => {
  const { sutun, id, sube_id } = req.belgeKaydi;
  res.set('Cache-Control', 'no-store');
  res.json(db.prepare(`SELECT id, dosya_adi, mime, boyut, zaman FROM belgeler WHERE ${sutun} = ? AND sube_id = ? ORDER BY id`).all(id, sube_id));
});

router.post('/', baglanti, express.raw({ type: 'application/octet-stream', limit: belge.SINIR }), (req, res) => {
  const mime = belge.mimeOku(req.body);
  if (!mime) return res.status(415).json({ error: 'JPEG, PNG veya PDF biçiminde en fazla 10 MB belge yükleyin' });
  let ad;
  try { ad = decodeURIComponent(req.get('X-Dosya-Adi') || 'Belge'); }
  catch { return res.status(400).json({ error: 'Geçersiz belge adı' }); }
  ad = ad.split(/[\\/]/).at(-1).split('').filter((k) => k.charCodeAt(0) >= 32).join('').trim().slice(0, 160) || 'Belge';
  const { id, sube_id, tur } = req.belgeKaydi;
  let yazilan;
  db.exec('BEGIN IMMEDIATE');
  try {
    const yeni = db.prepare(`INSERT INTO belgeler (sube_id, tur, satis_id, hasta_rapor_id, dosya_adi, mime, boyut, sha256, ekleyen_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, dosya_adi, mime, boyut, zaman`)
      .get(sube_id, tur, tur === 'recete' ? id : null, tur === 'rapor' ? id : null, ad, mime, req.body.length, belge.sha(req.body), req.user.id);
    belge.yaz(yeni, req.body);
    yazilan = yeni;
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    if (yazilan) belge.kaldir([yazilan]).tamamla();
    throw err;
  }
  res.status(201).json(yazilan);
});

router.get('/:id', (req, res) => {
  const b = db.prepare('SELECT * FROM belgeler WHERE id = ?').get(req.params.id);
  if (!subeErisimi(req, b)) return res.status(404).json({ error: 'Belge bulunamadı' });
  let veri;
  try { veri = belge.oku(b); }
  catch { return res.status(404).json({ error: 'Belge dosyası bulunamadı veya doğrulanamadı' }); }
  db.prepare('INSERT INTO belge_erisimleri (belge_id, kullanici_id) VALUES (?, ?)').run(b.id, req.user.id);
  res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.attachment(b.dosya_adi).type(b.mime).send(veri);
});

router.delete('/:id', (req, res) => {
  const b = db.prepare('SELECT * FROM belgeler WHERE id = ?').get(req.params.id);
  if (!subeErisimi(req, b)) return res.status(404).json({ error: 'Belge bulunamadı' });
  const dosya = belge.kaldir([b]);
  try { db.prepare('DELETE FROM belgeler WHERE id = ?').run(b.id); }
  catch (err) { dosya.geriAl(); throw err; }
  dosya.tamamla();
  res.sendStatus(204);
});

module.exports = router;
