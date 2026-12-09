// Cek / senet takibi: alinan ve verilen belgeler, vade yaklasanlar, ortalama vade
const express = require('express');
const { db } = require('../db');
const { yerelGun } = require('../zaman');

const router = express.Router();
const TARIH = require('../zaman').GUN_DENETIMI;
const DURUMLAR = ['portfoyde', 'tahsil_edildi', 'odendi', 'ciro_edildi', 'karsiliksiz', 'iade'];
const yuvarla = (n) => Math.round(n * 100) / 100;

function gunFarki(a, b) {
  return Math.round((Date.parse(a + 'T00:00:00Z') - Date.parse(b + 'T00:00:00Z')) / 86400000);
}

// Ortalama vade: tutar agirlikli vade gunu (Farmakom/Eczanem'deki "ortalama vade")
function ortalamaVade(belgeler, bugun) {
  const toplam = belgeler.reduce((t, b) => t + b.tutar, 0);
  if (!toplam) return null;
  const gun = belgeler.reduce((t, b) => t + gunFarki(b.vade_tarihi, bugun) * b.tutar, 0) / toplam;
  const tarih = new Date(Date.parse(bugun + 'T00:00:00Z') + Math.round(gun) * 86400000).toISOString().slice(0, 10);
  return { gun: Math.round(gun), tarih };
}

router.get('/', (req, res) => {
  const bugun = yerelGun();
  const params = [req.user.sube_id];
  let kosul = '';
  if (req.query.durum === 'acik') kosul = " AND c.durum = 'portfoyde'";
  else if (DURUMLAR.includes(req.query.durum)) {
    kosul = ' AND c.durum = ?';
    params.push(req.query.durum);
  }
  if (['alinan', 'verilen'].includes(req.query.yon)) {
    kosul += ' AND c.yon = ?';
    params.push(req.query.yon);
  }
  const belgeler = db
    .prepare(
      `SELECT c.*, u.ad_soyad AS kaydeden FROM cek_senetler c
       LEFT JOIN kullanicilar u ON u.id = c.kullanici_id
       WHERE c.sube_id = ?${kosul}
       ORDER BY c.durum <> 'portfoyde', c.vade_tarihi, c.id LIMIT 1000`
    )
    .all(...params)
    .map((b) => ({ ...b, kalan_gun: gunFarki(b.vade_tarihi, bugun) }));

  const acik = db.prepare("SELECT yon, tutar, vade_tarihi FROM cek_senetler WHERE sube_id = ? AND durum = 'portfoyde'").all(req.user.sube_id);
  const ozet = {};
  for (const yon of ['alinan', 'verilen']) {
    const l = acik.filter((b) => b.yon === yon);
    ozet[yon] = {
      adet: l.length,
      toplam: yuvarla(l.reduce((t, b) => t + b.tutar, 0)),
      vadesi_gecen: yuvarla(l.filter((b) => b.vade_tarihi < bugun).reduce((t, b) => t + b.tutar, 0)),
      yedi_gun: yuvarla(l.filter((b) => b.vade_tarihi >= bugun && gunFarki(b.vade_tarihi, bugun) <= 7).reduce((t, b) => t + b.tutar, 0)),
      ortalama_vade: ortalamaVade(l, bugun)
    };
  }
  res.json({ belgeler, ozet });
});

const { kilitliyseReddet } = require('../donemKilidi');

router.post('/', (req, res) => {
  const b = req.body || {};
  const tutar = typeof b.tutar === 'number' || typeof b.tutar === 'string' ? Number(b.tutar) : NaN;
  if (!['cek', 'senet'].includes(b.tur)) return res.status(400).json({ error: 'Tür çek veya senet olmalı' });
  if (!['alinan', 'verilen'].includes(b.yon)) return res.status(400).json({ error: 'Yön alınan veya verilen olmalı' });
  const taraf = String(b.taraf || '').trim().slice(0, 200);
  if (!taraf) return res.status(400).json({ error: 'Kimden alındığı / kime verildiği zorunlu' });
  if (!(yuvarla(tutar) > 0) || tutar > 1e9) return res.status(400).json({ error: 'Tutar geçersiz' });
  if (!TARIH.test(String(b.vade_tarihi || ''))) return res.status(400).json({ error: 'Vade tarihi geçersiz' });
  if (b.duzenleme_tarihi && !TARIH.test(String(b.duzenleme_tarihi))) return res.status(400).json({ error: 'Düzenleme tarihi geçersiz' });
  if (kilitliyseReddet(res, b.duzenleme_tarihi || yerelGun())) return;
  const tedarikciId = b.tedarikci_id ? Number(b.tedarikci_id) : null;
  if (tedarikciId && !db.prepare('SELECT 1 FROM tedarikciler WHERE id = ?').get(tedarikciId)) {
    return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  }
  const musteriId = b.musteri_id ? Number(b.musteri_id) : null;
  if (musteriId && !db.prepare('SELECT 1 FROM musteriler WHERE id = ?').get(musteriId)) {
    return res.status(404).json({ error: 'Müşteri bulunamadı' });
  }
  const id = db
    .prepare(
      `INSERT INTO cek_senetler (sube_id, tur, yon, taraf, tedarikci_id, musteri_id, belge_no, banka, tutar,
         duzenleme_tarihi, vade_tarihi, aciklama, kullanici_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      req.user.sube_id, b.tur, b.yon, taraf, tedarikciId, musteriId,
      b.belge_no ? String(b.belge_no).trim().slice(0, 60) : null,
      b.banka ? String(b.banka).trim().slice(0, 100) : null,
      yuvarla(tutar), b.duzenleme_tarihi || null, b.vade_tarihi,
      b.aciklama ? String(b.aciklama).trim().slice(0, 500) : null, req.user.id
    ).lastInsertRowid;
  res.status(201).json(db.prepare('SELECT * FROM cek_senetler WHERE id = ?').get(id));
});

// Durum degisikligi: alinan belge tahsil/ciro/karsiliksiz/iade, verilen belge odendi/iade
router.put('/:id/durum', (req, res) => {
  const belge = db.prepare('SELECT * FROM cek_senetler WHERE id = ? AND sube_id = ?').get(req.params.id, req.user.sube_id);
  if (!belge) return res.status(404).json({ error: 'Belge bulunamadı' });
  const durum = req.body && req.body.durum;
  const izinli = belge.yon === 'alinan'
    ? ['portfoyde', 'tahsil_edildi', 'ciro_edildi', 'karsiliksiz', 'iade']
    : ['portfoyde', 'odendi', 'karsiliksiz', 'iade'];
  if (!izinli.includes(durum)) return res.status(400).json({ error: 'Bu belge için geçersiz durum' });
  if (durum === belge.durum) return res.json(belge);
  if (belge.durum !== 'portfoyde' && durum !== 'portfoyde') {
    return res.status(409).json({ error: 'Yeni işlem için belgeyi önce portföye alın' });
  }
  const not = req.body.aciklama ? String(req.body.aciklama).trim().slice(0, 500) : null;
  const sonuc = db.prepare(
    `UPDATE cek_senetler SET durum = ?, durum_tarihi = ?, aciklama = COALESCE(?, aciklama) WHERE id = ? AND durum = ?`
  ).run(durum, durum === 'portfoyde' ? null : yerelGun(), not, belge.id, belge.durum);
  if (!sonuc.changes) return res.status(409).json({ error: 'Belgenin durumu değişti; listeyi yenileyin' });
  res.json(db.prepare('SELECT * FROM cek_senetler WHERE id = ?').get(belge.id));
});

router.delete('/:id', (req, res) => {
  if (req.user.rol !== 'admin') return res.status(403).json({ error: 'Silmek için yönetici yetkisi gerekir' });
  const belge = db.prepare('SELECT duzenleme_tarihi, olusturma FROM cek_senetler WHERE id = ? AND sube_id = ?').get(req.params.id, req.user.sube_id);
  if (belge && kilitliyseReddet(res, belge.duzenleme_tarihi || belge.olusturma)) return;
  const r = db.prepare('DELETE FROM cek_senetler WHERE id = ? AND sube_id = ?').run(req.params.id, req.user.sube_id);
  if (!r.changes) return res.status(404).json({ error: 'Belge bulunamadı' });
  res.json({ ok: true });
});

module.exports = router;
module.exports.ortalamaVade = ortalamaVade;
