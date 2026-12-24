const express = require('express');
const { iptalsizSatis } = require('../satisIptali');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { etkilesimleriBul, alerjiKontrol, hastaUyarilari, ciftAnahtari, normallestir } = require('../etkilesim');

const { etkenAnahtari } = require('../etkenMadde');

const router = express.Router();
const SEPET_SINIRI = 100;
const MADDE_UZUNLUK = 150;
const ACIKLAMA_UZUNLUK = 1000;

router.get('/', (req, res) => {
  res.json(db.prepare("SELECT * FROM etkilesimler ORDER BY CASE seviye WHEN 'ciddi' THEN 0 WHEN 'orta' THEN 1 ELSE 2 END, madde_a").all());
});

// Sepet (ve secildiyse musterinin son 90 gunluk alimlari) icin etkilesim kontrolu
router.post('/kontrol', (req, res) => {
  const ids = [...new Set((Array.isArray(req.body.ilac_ids) ? req.body.ilac_ids : []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, SEPET_SINIRI);
  const getir = db.prepare(
    `SELECT i.id, i.ad, i.etken_madde, i.gebelik_uyari, i.min_yas, i.yasli_uyari, COALESCE(b.atc_kodu, t.atc_kodu) AS atc_kodu
     FROM ilaclar i LEFT JOIN ilac_bilgi b ON b.ilac_id = i.id LEFT JOIN titck_ilaclar t ON t.barkod = i.barkod WHERE i.id = ?`
  );
  const sepet = ids.map((id) => getir.get(id)).filter(Boolean).map((u) => ({ ...u, kaynak: 'sepet' }));

  let gecmis = [];
  let alerji = [];
  let hasta = [];
  const musteriId = Number(req.body.musteri_id) || null;
  if (musteriId) {
    gecmis = db
      .prepare(
        `SELECT DISTINCT i.id, i.ad, i.etken_madde
         FROM satis_kalemleri sk
         JOIN satislar sa ON sa.id = sk.satis_id
         JOIN ilaclar i ON i.id = sk.ilac_id
         WHERE sa.musteri_id = ? AND ${iptalsizSatis('sa')} AND sa.tarih >= datetime('now', '-90 days')`
      )
      .all(musteriId)
      .filter((u) => !ids.includes(u.id))
      .map((u) => ({ ...u, kaynak: 'gecmis' }));
    const musteri = db
      .prepare(
        `SELECT m.saglik_notu, m.dogum_tarihi, m.gebelik_durumu,
                (SELECT deger1 FROM musteri_olcumleri o WHERE o.musteri_id = m.id AND o.tip = 'kilo' ORDER BY o.tarih DESC, o.id DESC LIMIT 1) AS kilo
         FROM musteriler m WHERE m.id = ?`
      )
      .get(musteriId);
    alerji = alerjiKontrol(musteri && musteri.saglik_notu, sepet);
    hasta = hastaUyarilari(musteri, sepet);
  }

  const { etkilesimler, mukerrer } = etkilesimleriBul([...sepet, ...gecmis]);
  res.json({ etkilesimler, mukerrer, alerji, hasta });
});

router.post('/', requireRole('admin', 'eczaci'), (req, res) => {
  const { seviye, aciklama } = req.body;
  // Yazi olmayan deger (nesne, liste) "[object Object]" adli madde olarak kaydedilmesin
  if (typeof req.body.madde_a !== 'string' || typeof req.body.madde_b !== 'string') return res.status(400).json({ error: 'İki farklı etken madde girin' });
  const a = normallestir(req.body.madde_a);
  const b = normallestir(req.body.madde_b);
  if (!a || !b || a === b) return res.status(400).json({ error: 'İki farklı etken madde girin' });
  if (a.length > MADDE_UZUNLUK || b.length > MADDE_UZUNLUK) return res.status(400).json({ error: `Etken madde adı en fazla ${MADDE_UZUNLUK} karakter olabilir` });
  if (!['ciddi', 'orta', 'hafif'].includes(seviye)) return res.status(400).json({ error: 'Geçersiz seviye' });
  if (typeof aciklama !== 'string' || !aciklama.trim()) return res.status(400).json({ error: 'Açıklama zorunludur' });
  if (aciklama.trim().length > ACIKLAMA_UZUNLUK) return res.status(400).json({ error: `Açıklama en fazla ${ACIKLAMA_UZUNLUK} karakter olabilir` });
  const kokler = (p, q) => ciftAnahtari(etkenAnahtari(p), etkenAnahtari(q)).join('|');
  if (!etkenAnahtari(a) || !etkenAnahtari(b)) return res.status(400).json({ error: 'Etken madde adını yazın; yalnız doz ya da ilaç biçimi yeterli değil' });
  if (etkenAnahtari(a) === etkenAnahtari(b)) return res.status(400).json({ error: 'İki ad aynı etken maddeyi gösteriyor; iki farklı etken madde girin' });
  const yeniKok = kokler(a, b);
  const ayni = db.prepare('SELECT madde_a, madde_b FROM etkilesimler').all().find((k) => kokler(k.madde_a, k.madde_b) === yeniKok);
  if (ayni) return res.status(409).json({ error: `Bu etkileşim zaten kayıtlı: ${ayni.madde_a} + ${ayni.madde_b}` });
  const [x, y] = ciftAnahtari(a, b);
  try {
    const info = db
      .prepare('INSERT INTO etkilesimler (madde_a, madde_b, seviye, aciklama) VALUES (?, ?, ?, ?)')
      .run(x, y, seviye, aciklama.trim());
    res.status(201).json(db.prepare('SELECT * FROM etkilesimler WHERE id = ?').get(info.lastInsertRowid));
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) return res.status(409).json({ error: 'Bu etkileşim zaten kayıtlı' });
    res.status(500).json({ error: 'Etkileşim eklenemedi' });
  }
});

router.delete('/:id', requireRole('admin', 'eczaci'), (req, res) => {
  const info = db.prepare('DELETE FROM etkilesimler WHERE id = ?').run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: 'Etkileşim bulunamadı' });
  res.status(204).end();
});

module.exports = router;
