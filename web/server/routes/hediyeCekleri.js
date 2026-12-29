// Hediye cekleri: satis (kasaya para girer, ciro degil), kasada kod sorgusu, iptal (kullanilmamis cek, para geri verilir)
const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { yerelGun, gecerliGun } = require('../zaman');
const { tutarOku } = require('../girdi');
const H = require('../hediyeCeki');

const router = express.Router();
const y2 = (n) => Math.round(n * 100) / 100;
const EN_YUKSEK = 100000;
const kasaKapaliMi = (subeId) => Boolean(db.prepare('SELECT 1 FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(subeId, yerelGun()));
const kullanilan = (c) => y2(c.tutar - c.bakiye);

router.get('/', requireRole('admin', 'eczaci'), (req, res) => {
  const liste = db
    .prepare(`SELECT hediye_cekleri.*, u.ad_soyad AS satan, ${H.IADEDEN_CEK} AS iadeden FROM hediye_cekleri LEFT JOIN kullanicilar u ON u.id = hediye_cekleri.kullanici_id
              WHERE hediye_cekleri.sube_id = ? ORDER BY hediye_cekleri.id DESC LIMIT 500`)
    .all(req.user.sube_id);
  const acik = db.prepare("SELECT COALESCE(SUM(bakiye), 0) AS b, COUNT(*) AS n FROM hediye_cekleri WHERE sube_id = ? AND durum = 'aktif' AND bakiye > 0").get(req.user.sube_id);
  res.json({ cekler: liste.map((c) => ({ ...c, kullanilan: kullanilan(c) })), acik_bakiye: y2(acik.b), acik_adet: acik.n });
});

// Kasada: kodla bakiye sorgusu (kasiyer dahil)
router.get('/kod/:kod', (req, res) => {
  const r = H.kullanilabilirCek(req.user.sube_id, req.params.kod);
  if (r.hata) return res.status(r.kod).json({ error: r.hata });
  const c = r.cek;
  res.json({ id: c.id, kod: c.kod, bakiye: c.bakiye, tutar: c.tutar, son_kullanma: c.son_kullanma, alici_adi: c.alici_adi });
});

router.get('/:id', requireRole('admin', 'eczaci'), (req, res) => {
  const c = db.prepare('SELECT * FROM hediye_cekleri WHERE id = ? AND sube_id = ?').get(req.params.id, req.user.sube_id);
  if (!c) return res.status(404).json({ error: 'Hediye çeki bulunamadı' });
  res.json({ ...c, kullanilan: kullanilan(c), hareketler: db.prepare('SELECT * FROM hediye_ceki_hareketleri WHERE cek_id = ? ORDER BY id').all(c.id) });
});

// Cek satisi: para kasaya (nakit) ya da POS'a (kart) girer; ciroya sayilmaz (cek kullanilinca satis cirosu olur)
router.post('/', (req, res) => {
  const b = req.body || {};
  const tutar = y2(tutarOku(b.tutar));
  if (!(tutar > 0) || tutar > EN_YUKSEK) return res.status(400).json({ error: `Tutar 0 ile ${EN_YUKSEK.toLocaleString('tr-TR')} TL arasında olmalı` });
  const odeme = b.odeme_tipi || 'nakit';
  if (!['nakit', 'kredi_karti'].includes(odeme)) return res.status(400).json({ error: 'Hediye çeki nakit ya da kartla satılır' });
  if (b.alici_adi != null && (typeof b.alici_adi !== 'string' || b.alici_adi.length > 100)) return res.status(400).json({ error: 'Alıcı adı en fazla 100 karakter' });
  if (b.son_kullanma && !(typeof b.son_kullanma === 'string' && gecerliGun(b.son_kullanma) && b.son_kullanma >= yerelGun())) {
    return res.status(400).json({ error: 'Son kullanma tarihi geçersiz' });
  }
  if (kasaKapaliMi(req.user.sube_id)) return res.status(409).json({ error: 'Bugünün kasası kapatıldı; hediye çeki satılamaz' });
  const kod = H.kodUret();
  const id = Number(
    db.prepare('INSERT INTO hediye_cekleri (sube_id, kod, tutar, bakiye, odeme_tipi, alici_adi, son_kullanma, kullanici_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(req.user.sube_id, kod, tutar, tutar, odeme, (b.alici_adi || '').trim() || null, b.son_kullanma || null, req.user.id).lastInsertRowid
  );
  db.prepare('INSERT INTO hediye_ceki_hareketleri (cek_id, tutar, aciklama) VALUES (?, ?, ?)').run(id, tutar, `Satış (${odeme === 'nakit' ? 'nakit' : 'kart'})`);
  res.status(201).json(db.prepare('SELECT * FROM hediye_cekleri WHERE id = ?').get(id));
});

// Iptal: yalnizca hic kullanilmamis cek; para musteriye ceki satarken alinan yolla geri verilir
router.post('/:id/iptal', requireRole('admin'), (req, res) => {
  const c = db.prepare('SELECT * FROM hediye_cekleri WHERE id = ? AND sube_id = ?').get(req.params.id, req.user.sube_id);
  if (!c) return res.status(404).json({ error: 'Hediye çeki bulunamadı' });
  if (c.durum === 'iptal') return res.status(409).json({ error: 'Hediye çeki zaten iptal edilmiş' });
  if (c.bakiye !== c.tutar) return res.status(409).json({ error: 'Kullanılmış hediye çeki iptal edilemez' });
  if (kasaKapaliMi(req.user.sube_id)) return res.status(409).json({ error: 'Bugünün kasası kapatıldı; iptal yarın yapılabilir' });
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare("UPDATE hediye_cekleri SET durum = 'iptal', bakiye = 0, iptal_tarihi = datetime('now') WHERE id = ?").run(c.id);
    db.prepare('INSERT INTO hediye_ceki_hareketleri (cek_id, tutar, aciklama) VALUES (?, ?, ?)').run(c.id, -c.tutar, 'İptal (para geri verildi)');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.json(db.prepare('SELECT * FROM hediye_cekleri WHERE id = ?').get(c.id));
});

module.exports = router;
