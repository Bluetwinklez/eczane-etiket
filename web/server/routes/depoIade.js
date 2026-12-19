// Depoya iade: miadi yaklasan partiler, geldikleri depoya (tedarikci) gore gruplanir; secilenler iade edilir,
// stoktan duser, tedarikci carisine iade olarak islenir ve yazdirilabilir iade formu olusur.
const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { partiCikis } = require('../partiler');
const { yerelGun } = require('../zaman');

const router = express.Router();
const yonetici = requireRole('admin', 'eczaci');
// Iade adaylari ve iade kayitlari alis maliyeti icerir: kasiyer goremez
router.use(yonetici);
const y2 = (n) => Math.round(n * 100) / 100;
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pozitifTamSayi = (v) => {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

// Partinin hangi depodan geldigi: ayni parti numarali mal kabul; yoksa urunun son mal kabulu
function partiKaynagi(p, subeId) {
  const sorgu = db.prepare(
    `SELECT mk.tedarikci_id, k.birim_maliyet, k.parti_no FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
     WHERE k.ilac_id = ? AND mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL ${p.parti_no ? 'AND k.parti_no = ?' : ''} ORDER BY mk.tarih DESC, mk.id DESC, k.id LIMIT 1`
  );
  const tam = p.parti_no ? sorgu.get(p.ilac_id, subeId, p.parti_no) : null;
  if (tam) return { ...tam, eslesme: 'parti' };
  const son = db
    .prepare(
      `SELECT mk.tedarikci_id, k.birim_maliyet FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
       WHERE k.ilac_id = ? AND mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL ORDER BY mk.tarih DESC, mk.id DESC, k.id LIMIT 1`
    )
    .get(p.ilac_id, subeId);
  return son ? { ...son, eslesme: 'son_alis' } : { tedarikci_id: null, birim_maliyet: null, eslesme: null };
}

function iadeAdaylari(subeId, sinir) {
  // Adayları bir kez çıkar. SQLite, iki eşleşme tablosuna otomatik dizinle erişebilir.
  return db
    .prepare(
      `WITH adaylar AS MATERIALIZED (
         SELECT p.id AS parti_id, p.ilac_id, p.parti_no, p.skt, p.miktar, i.ad, i.barkod, i.alis_fiyati
         FROM ilac_partileri p
         JOIN ilaclar i ON i.id = p.ilac_id
         WHERE p.sube_id = ? AND p.miktar > 0 AND p.skt IS NOT NULL AND p.skt <= ?
       ),
       aday_ilaclar AS (
         SELECT DISTINCT ilac_id FROM adaylar
       ),
       kabuller AS MATERIALIZED (
         SELECT
           k.ilac_id,
           k.parti_no,
           mk.tedarikci_id,
           k.birim_maliyet,
           mk.tarih,
           mk.id AS mk_id,
           k.id AS kalem_id
         FROM aday_ilaclar ai
         CROSS JOIN mal_kabul_kalemleri k ON k.ilac_id = ai.ilac_id
         JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
         WHERE mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL
       ),
       parti_eslesme AS MATERIALIZED (
         SELECT ilac_id, parti_no, tedarikci_id, birim_maliyet
         FROM (
           SELECT
             ilac_id,
             parti_no,
             tedarikci_id,
             birim_maliyet,
             ROW_NUMBER() OVER (PARTITION BY ilac_id, parti_no ORDER BY tarih DESC, mk_id DESC, kalem_id) AS rn
           FROM kabuller
           WHERE parti_no IS NOT NULL AND parti_no != ''
         )
         WHERE rn = 1
       ),
       son_alis AS MATERIALIZED (
         SELECT ilac_id, tedarikci_id, birim_maliyet
         FROM (
           SELECT
             ilac_id,
             tedarikci_id,
             birim_maliyet,
             ROW_NUMBER() OVER (PARTITION BY ilac_id ORDER BY tarih DESC, mk_id DESC, kalem_id) AS rn
           FROM kabuller
         )
         WHERE rn = 1
       )
       SELECT
         a.parti_id,
         a.ilac_id,
         a.parti_no,
         a.skt,
         a.miktar,
         a.ad,
         a.barkod,
         a.alis_fiyati,
         CASE
           WHEN pe.ilac_id IS NOT NULL THEN pe.tedarikci_id
           WHEN sa.ilac_id IS NOT NULL THEN sa.tedarikci_id
           ELSE NULL
         END AS tedarikci_id,
         CASE
           WHEN pe.ilac_id IS NOT NULL THEN pe.birim_maliyet
           WHEN sa.ilac_id IS NOT NULL THEN sa.birim_maliyet
           ELSE NULL
         END AS kaynak_birim_maliyet,
         CASE
           WHEN pe.ilac_id IS NOT NULL THEN 'parti'
           WHEN sa.ilac_id IS NOT NULL THEN 'son_alis'
           ELSE NULL
         END AS eslesme,
         t.firma_adi AS tedarikci_adi
       FROM adaylar a
       LEFT JOIN parti_eslesme pe
         ON pe.ilac_id = a.ilac_id
        AND pe.parti_no = a.parti_no
       LEFT JOIN son_alis sa
         ON sa.ilac_id = a.ilac_id
       LEFT JOIN tedarikciler t
         ON t.id = CASE
           WHEN pe.ilac_id IS NOT NULL THEN pe.tedarikci_id
           WHEN sa.ilac_id IS NOT NULL THEN sa.tedarikci_id
           ELSE NULL
         END
       ORDER BY a.skt, a.ad`
    )
    .all(subeId, sinir, subeId);
}

router.get('/adaylar', (req, res) => {
  const gun = Math.min(730, Math.max(1, Number(req.query.gun) || 120));
  const sinir = yerelGun(gun);
  const partiler = iadeAdaylari(req.user.sube_id, sinir);
  const gruplar = new Map();
  const bugunMs = new Date(yerelGun() + 'T00:00:00Z').getTime();
  for (const p of partiler) {
    const anahtar = p.tedarikci_id || 0;
    if (!gruplar.has(anahtar)) {
      gruplar.set(anahtar, {
        tedarikci_id: p.tedarikci_id,
        tedarikci_adi: p.tedarikci_adi || 'Depo bilinmiyor',
        kalemler: [],
        toplam: 0
      });
    }
    const g = gruplar.get(anahtar);
    const birim = y2(p.kaynak_birim_maliyet ?? p.alis_fiyati ?? 0);
    const kalan = Math.round((new Date(p.skt + 'T00:00:00Z').getTime() - bugunMs) / 86400000);
    g.kalemler.push({
      parti_id: p.parti_id,
      ilac_id: p.ilac_id,
      parti_no: p.parti_no,
      skt: p.skt,
      miktar: p.miktar,
      ad: p.ad,
      barkod: p.barkod,
      alis_fiyati: p.alis_fiyati,
      birim_maliyet: birim,
      tutar: y2(birim * p.miktar),
      kalan_gun: kalan,
      gecti: kalan < 0,
      eslesme: p.eslesme
    });
    g.toplam = y2(g.toplam + birim * p.miktar);
  }
  res.json({ gun, gruplar: [...gruplar.values()].sort((a, b2) => (a.tedarikci_id ? 0 : 1) - (b2.tedarikci_id ? 0 : 1) || b2.toplam - a.toplam) });
});

router.get('/', (req, res) => {
  res.json(
    db
      .prepare(
        `SELECT d.*, t.firma_adi, u.ad_soyad AS kullanici_adi, (SELECT SUM(adet) FROM depo_iade_kalemleri WHERE iade_id = d.id) AS adet
         FROM depo_iadeleri d LEFT JOIN tedarikciler t ON t.id = d.tedarikci_id LEFT JOIN kullanicilar u ON u.id = d.kullanici_id
         WHERE d.sube_id = ? ORDER BY d.tarih DESC, d.id DESC LIMIT 100`
      )
      .all(req.user.sube_id)
  );
});

router.get('/:id', (req, res) => {
  const d = db
    .prepare(
      `SELECT d.*, t.firma_adi, t.telefon AS tedarikci_telefon, t.vergi_no, s.ad AS sube_adi, s.adres AS sube_adres, s.telefon AS sube_telefon, u.ad_soyad AS kullanici_adi
       FROM depo_iadeleri d LEFT JOIN tedarikciler t ON t.id = d.tedarikci_id JOIN subeler s ON s.id = d.sube_id LEFT JOIN kullanicilar u ON u.id = d.kullanici_id
       WHERE d.id = ? AND d.sube_id = ?`
    )
    .get(Number(req.params.id), req.user.sube_id);
  if (!d) return res.status(404).json({ error: 'İade bulunamadı' });
  d.kalemler = db
    .prepare('SELECT k.*, i.ad, i.barkod FROM depo_iade_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id WHERE k.iade_id = ? ORDER BY i.ad')
    .all(d.id)
    .map((k) => ({ ...k, tutar: y2(k.adet * k.birim_maliyet) }));
  res.json(d);
});

router.post('/', yonetici, (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const b = req.body;
  const tedarikciId = b.tedarikci_id == null || b.tedarikci_id === '' ? null : pozitifTamSayi(b.tedarikci_id);
  if (b.tedarikci_id != null && b.tedarikci_id !== '' && !tedarikciId) return res.status(400).json({ error: 'Depo geçersiz' });
  if (tedarikciId && !db.prepare('SELECT id FROM tedarikciler WHERE id = ?').get(tedarikciId)) return res.status(404).json({ error: 'Depo bulunamadı' });
  const kalemler = Array.isArray(b.kalemler) ? b.kalemler : [];
  if (!kalemler.length) return res.status(400).json({ error: 'İade edilecek ürün seçin' });
  if (b.belge_no != null && ((typeof b.belge_no !== 'string' && typeof b.belge_no !== 'number') || String(b.belge_no).length > 60)) {
    return res.status(400).json({ error: 'Belge numarası geçersiz' });
  }
  if (b.aciklama != null && (typeof b.aciklama !== 'string' || b.aciklama.length > 500)) {
    return res.status(400).json({ error: 'Açıklama geçersiz' });
  }
  const belgeNo = String(b.belge_no ?? '').trim() || null;
  const aciklama = typeof b.aciklama === 'string' ? b.aciklama.trim() || null : null;
  const sube = req.user.sube_id;
  const hazir = [];
  for (const k of kalemler) {
    if (!duzNesneMi(k)) return res.status(400).json({ error: 'Geçersiz kalem' });
    const partiId = pozitifTamSayi(k.parti_id);
    if (!partiId) return res.status(400).json({ error: 'Parti geçersiz' });
    const adet = typeof k.adet === 'string' ? Number(k.adet) : k.adet;
    const p = db.prepare('SELECT p.*, i.ad, i.alis_fiyati FROM ilac_partileri p JOIN ilaclar i ON i.id = p.ilac_id WHERE p.id = ? AND p.sube_id = ?').get(partiId, sube);
    if (!p) return res.status(404).json({ error: 'Parti bulunamadı' });
    if (!Number.isSafeInteger(adet) || adet < 1) return res.status(400).json({ error: 'Geçersiz iade adedi' });
    // Ayni parti iki satirda yazilirsa eldekinden fazla mal iade edilmis gorunur
    if (hazir.some((h) => h.p.id === p.id)) return res.status(400).json({ error: `${p.ad}: aynı parti iki kez yazılamaz` });
    const kaynak = partiKaynagi(p, sube);
    const birim = k.birim_maliyet != null ? Number(k.birim_maliyet) : kaynak.birim_maliyet ?? p.alis_fiyati ?? 0;
    if (!Number.isFinite(birim) || birim < 0 || birim > 1e7) return res.status(400).json({ error: `${p.ad}: birim maliyet geçersiz` });
    hazir.push({ p, adet, birim: y2(birim) });
  }
  const toplam = y2(hazir.reduce((t, h) => t + h.adet * h.birim, 0));
  const depoAdi = tedarikciId ? db.prepare('SELECT firma_adi FROM tedarikciler WHERE id = ?').get(tedarikciId).firma_adi : 'depo';
  db.exec('BEGIN IMMEDIATE');
  try {
    if (belgeNo && db.prepare('SELECT 1 FROM depo_iadeleri WHERE sube_id = ? AND tedarikci_id IS ? AND trim(belge_no) = ?')
      .get(sube, tedarikciId, belgeNo)) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu iade belgesi zaten kaydedilmiş' });
    }
    const iadeId = Number(
      db
        .prepare('INSERT INTO depo_iadeleri (sube_id, tedarikci_id, belge_no, toplam, aciklama, kullanici_id) VALUES (?, ?, ?, ?, ?, ?)')
        .run(sube, tedarikciId, belgeNo, toplam, aciklama, req.user.id).lastInsertRowid
    );
    const kalem = db.prepare('INSERT INTO depo_iade_kalemleri (iade_id, ilac_id, parti_id, parti_no, skt, adet, birim_maliyet) VALUES (?, ?, ?, ?, ?, ?, ?)');
    const stokDus = db.prepare('UPDATE ilac_stok SET stok = stok - ? WHERE ilac_id = ? AND sube_id = ? AND stok >= ?');
    for (const h of hazir) {
      const [cikis] = partiCikis(h.p.ilac_id, sube, h.adet, h.p.id);
      if (cikis?.adet !== h.adet || !stokDus.run(h.adet, h.p.ilac_id, sube, h.adet).changes) {
        db.exec('ROLLBACK');
        return res.status(400).json({ error: `${h.p.ad}: iade için parti veya şube stoku yetersiz` });
      }
      db.prepare("INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, 'cikis', ?, ?)").run(
        h.p.ilac_id, sube, h.adet, `Depoya iade (${depoAdi}) #${iadeId}${h.p.parti_no ? ' · parti ' + h.p.parti_no : ''}`
      );
      kalem.run(iadeId, h.p.ilac_id, h.p.id, h.p.parti_no, h.p.skt, h.adet, h.birim);
    }
    // Tedarikci carisinde alacak (iade) olarak gorunur
    if (tedarikciId && toplam > 0) {
      db.prepare(
        `INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, odeme_sekli, aciklama, kullanici_id)
         VALUES (?, ?, 'odeme', ?, ?, ?, 'iade', ?, ?)`
      ).run(tedarikciId, sube, toplam, belgeNo || `IADE-${iadeId}`, yerelGun(), `Miadı yaklaşan ürün iadesi #${iadeId}`, req.user.id);
    }
    db.exec('COMMIT');
    res.status(201).json({ id: iadeId, toplam });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'İade kaydedilemedi: ' + err.message });
  }
});

module.exports = router;
