const { iptalsizSatis } = require('../satisIptali');
const { yerelGun } = require('../zaman');
const express = require('express');
const { servisYaniti, yanitla } = require('../servis');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { URUN_TIPLERI } = require('../sabitler');
const { aktifKampanyalar, kampanyaIndirimi, sktKampanyalariniKapat } = require('../kampanyalar');

const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const sayiGirdisi = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '') ? Number(v) : NaN);

const TARIH_DESENI = require('../zaman').GUN_DENETIMI;

function durumHesapla(k, bugun) {
  if (!k.aktif) return 'pasif';
  if (k.baslangic && k.baslangic > bugun) return 'planlandi';
  if (k.bitis && k.bitis < bugun) return 'sona_erdi';
  return 'aktif';
}

function hedefAdi(k) {
  if (k.hedef_tip === 'tumu') return 'Tüm reçetesiz ürünler';
  if (k.hedef_tip === 'urun_tipi') return URUN_TIPLERI[k.hedef_deger] || k.hedef_deger;
  if (k.hedef_tip === 'kategori') return `Kategori: ${k.hedef_deger}`;
  return k.hedef_urun_adi || `Ürün #${k.hedef_deger}`;
}

function zenginlestir(rows) {
  const bugun = yerelGun();
  return rows.map((k) => ({ ...k, durum: durumHesapla(k, bugun), hedef_adi: hedefAdi(k) }));
}

// Iptal edilen satis kampanya kullanimina sayilmaz
const IPTALSIZ = ` AND EXISTS (SELECT 1 FROM satislar sa WHERE sa.id = sk.satis_id AND ${iptalsizSatis('sa')})`;
const LISTE_SQL = `
  SELECT k.*, i.ad AS hedef_urun_adi,
         (SELECT COUNT(*) FROM satis_kalemleri sk WHERE sk.kampanya_id = k.id${IPTALSIZ}) AS kullanim_sayisi,
         (SELECT COALESCE(SUM(sk.kalem_indirimi), 0) FROM satis_kalemleri sk WHERE sk.kampanya_id = k.id${IPTALSIZ}) AS toplam_indirim
  FROM kampanyalar k
  LEFT JOIN ilaclar i ON k.hedef_tip = 'urun' AND i.id = CAST(k.hedef_deger AS INTEGER)`;

function dogrula(body) {
  if (!duzNesneMi(body)) return 'Geçersiz istek gövdesi';
  const { ad, tip, hedef_tip, hedef_deger, indirim_yuzdesi, al_adet, ode_adet, baslangic, bitis } = body;
  if (typeof ad !== 'string' || !ad.trim()) return 'Kampanya adı zorunludur';
  if (ad.trim().length > 120) return 'Kampanya adı en fazla 120 karakter olabilir';
  if (!['yuzde', 'x_al_y_ode'].includes(tip)) return 'Geçersiz kampanya tipi';
  if (!['tumu', 'urun', 'kategori', 'urun_tipi'].includes(hedef_tip)) return 'Geçersiz hedef tipi';
  if (hedef_tip === 'urun') {
    const ilacId = sayiGirdisi(hedef_deger);
    const ilac = Number.isSafeInteger(ilacId) && ilacId > 0 ? db.prepare('SELECT id, receteli FROM ilaclar WHERE id = ?').get(ilacId) : null;
    if (!ilac) return 'Hedef ürün bulunamadı';
    if (ilac.receteli) return 'Reçeteli ilaçlara kampanya uygulanamaz';
  }
  if (hedef_tip === 'kategori' && (typeof hedef_deger !== 'string' || !hedef_deger.trim() || hedef_deger.length > 100)) return 'Kategori adı zorunludur';
  if (hedef_tip === 'urun_tipi' && (typeof hedef_deger !== 'string' || !Object.prototype.hasOwnProperty.call(URUN_TIPLERI, hedef_deger))) {
    return 'Geçersiz ürün tipi';
  }
  if (tip === 'yuzde') {
    const y = sayiGirdisi(indirim_yuzdesi);
    if (!(y > 0 && y <= 90)) return 'İndirim yüzdesi 0-90 arasında olmalı';
  } else {
    const al = sayiGirdisi(al_adet);
    const ode = sayiGirdisi(ode_adet);
    if (!Number.isInteger(al) || !Number.isInteger(ode) || ode < 1 || al <= ode || al > 20) {
      return '"X al Y öde" için X > Y >= 1 olmalı (örn. 3 al 2 öde)';
    }
  }
  if (baslangic != null && baslangic !== '' && (typeof baslangic !== 'string' || !TARIH_DESENI.test(baslangic))) return 'Başlangıç tarihi geçersiz';
  if (bitis != null && bitis !== '' && (typeof bitis !== 'string' || !TARIH_DESENI.test(bitis))) return 'Bitiş tarihi geçersiz';
  if (baslangic && bitis && bitis < baslangic) return 'Bitiş tarihi başlangıçtan önce olamaz';
  return null;
}

function kayitDegerleri(body) {
  const yuzdeMi = body.tip === 'yuzde';
  return [
    String(body.ad).trim(),
    body.tip,
    body.hedef_tip,
    body.hedef_tip === 'tumu' ? null : String(body.hedef_deger).trim(),
    yuzdeMi ? Number(body.indirim_yuzdesi) : null,
    yuzdeMi ? null : Number(body.al_adet),
    yuzdeMi ? null : Number(body.ode_adet),
    body.baslangic || null,
    body.bitis || null,
    body.aktif === false || body.aktif === 0 ? 0 : 1
  ];
}

router.get('/', (req, res) => {
  sktKampanyalariniKapat();
  res.json(zenginlestir(db.prepare(`${LISTE_SQL} WHERE k.skt_sube_id IS NULL OR k.skt_sube_id = ? ORDER BY k.aktif DESC, k.id DESC`).all(req.user.sube_id)));
});

// POS ve kasiyerler icin bugun gecerli kampanyalar
router.get('/aktif', (req, res) => {
  const ids = aktifKampanyalar(yerelGun(), req.user.sube_id).map((k) => k.id);
  if (!ids.length) return res.json([]);
  const rows = db.prepare(`${LISTE_SQL} WHERE k.id IN (${ids.map(() => '?').join(',')}) ORDER BY k.ad`).all(...ids);
  res.json(zenginlestir(rows));
});

// SKT'si yaklasan, recetesiz ve elde stogu olan urunler icin indirim onerisi:
// 15 gun ve alti %30, 30 gun ve alti %20, 60 gun ve alti %10. Zaten aktif
// kampanyasi olan urunler listelenmez.
router.get('/skt-onerileri', requireRole('admin', 'eczaci'), (req, res) => {
  const bugun = yerelGun();
  sktKampanyalariniKapat(bugun);
  const sayfali = req.query.limit !== undefined;
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
  const offset = Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number.parseInt(req.query.offset, 10) || 0));
  const sorgu = db.prepare(
    `SELECT i.id AS ilac_id, i.ad, i.satis_fiyati, MIN(p.skt) AS skt, SUM(p.miktar) AS miktar,
            CAST(julianday(MIN(p.skt)) - julianday(?) AS INTEGER) AS kalan_gun
     FROM ilac_partileri p JOIN ilaclar i ON i.id = p.ilac_id
     WHERE p.sube_id = ? AND p.miktar > 0 AND p.skt IS NOT NULL AND i.receteli = 0
       AND p.skt >= date(?, '+7 days') AND p.skt <= date(?, '+60 days')
       AND NOT EXISTS (
         SELECT 1 FROM kampanyalar k WHERE k.aktif = 1 AND k.hedef_tip = 'urun'
           AND k.hedef_deger = CAST(i.id AS TEXT) AND (k.bitis IS NULL OR k.bitis >= ?)
           AND (k.skt_sube_id IS NULL OR k.skt_sube_id = p.sube_id)
       )
     GROUP BY i.id ORDER BY skt, i.id${sayfali ? ' LIMIT ? OFFSET ?' : ''}`
  );
  const rows = sorgu.all(bugun, req.user.sube_id, bugun, bugun, bugun, ...(sayfali ? [limit + 1, offset] : []));
  const satirlar = (sayfali ? rows.slice(0, limit) : rows)
    .map((r) => ({ ...r, onerilen_yuzde: r.kalan_gun <= 15 ? 30 : r.kalan_gun <= 30 ? 20 : 10 }));
  res.json(sayfali ? { satirlar, devam: rows.length > limit } : satirlar);
});

router.post('/skt', requireRole('admin', 'eczaci'), (req, res) => {
  const { ilac_id, skt } = req.body;
  const ilacId = Number(ilac_id);
  const yuzde = Number(req.body.indirim_yuzdesi);
  const subeId = req.user.sube_id;
  const bugun = yerelGun();
  if (!Number.isSafeInteger(ilacId) || ilacId < 1 || typeof skt !== 'string' ||
      !TARIH_DESENI.test(skt) || !(yuzde > 0 && yuzde <= 90)) {
    return res.status(400).json({ error: 'Ürün, SKT veya indirim yüzdesi geçersiz.' });
  }
  let sonuc;
  let bitis;
  db.exec('BEGIN IMMEDIATE');
  try {
    sktKampanyalariniKapat(bugun);
    const uygun = db.prepare(`SELECT i.ad, date(p.skt, '-7 days') AS bitis FROM ilaclar i
      JOIN ilac_partileri p ON p.ilac_id = i.id
      WHERE i.id = ? AND i.receteli = 0 AND p.sube_id = ? AND p.miktar > 0 AND p.skt = ?
        AND p.skt >= date(?, '+7 days') AND p.skt <= date(?, '+90 days') LIMIT 1`).get(ilacId, subeId, skt, bugun, bugun);
    if (!uygun) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'Bu şubede kampanyaya uygun reçetesiz parti bulunamadı.' });
    }
    const mevcut = db.prepare(`SELECT id FROM kampanyalar WHERE aktif = 1 AND hedef_tip = 'urun' AND hedef_deger = ?
      AND (bitis IS NULL OR bitis >= ?) AND (skt_sube_id IS NULL OR skt_sube_id = ?)`).get(String(ilacId), bugun, subeId);
    if (mevcut) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu ürün için zaten bir kampanya var.' });
    }
    bitis = uygun.bitis;
    sonuc = db.prepare(`INSERT INTO kampanyalar
      (ad, tip, hedef_tip, hedef_deger, indirim_yuzdesi, baslangic, bitis, skt_tarihi, skt_sube_id)
      VALUES (?, 'yuzde', 'urun', ?, ?, ?, ?, ?, ?)`).run(
      `SKT indirimi: ${uygun.ad}`, String(ilacId), yuzde, bugun, uygun.bitis, skt, subeId
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.status(201).json({ id: Number(sonuc.lastInsertRowid), bitis });
});

router.get('/:id/raf-etiketi', requireRole('admin', 'eczaci'), (req, res) => {
  const kampanya = aktifKampanyalar(yerelGun(), req.user.sube_id)
    .find((k) => k.id === Number(req.params.id) && k.skt_tarihi);
  if (!kampanya) return res.status(404).json({ error: 'Aktif SKT kampanyası bulunamadı.' });
  const ilac = db.prepare('SELECT id, ad, barkod, satis_fiyati FROM ilaclar WHERE id = ? AND receteli = 0')
    .get(Number(kampanya.hedef_deger));
  if (!ilac) return res.status(404).json({ error: 'Kampanya ürünü bulunamadı.' });
  res.json({
    ...ilac, satis_fiyati: Math.round((ilac.satis_fiyati - kampanyaIndirimi(kampanya, ilac.satis_fiyati, 1)) * 100) / 100,
    skt: kampanya.skt_tarihi, bitis: kampanya.bitis
  });
});

router.post('/', requireRole('admin', 'eczaci'), (req, res) => {
  const hata = dogrula(req.body);
  if (hata) return res.status(400).json({ error: hata });
  const info = db
    .prepare(
      `INSERT INTO kampanyalar (ad, tip, hedef_tip, hedef_deger, indirim_yuzdesi, al_adet, ode_adet, baslangic, bitis, aktif)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(...kayitDegerleri(req.body));
  const kayit = db.prepare(`${LISTE_SQL} WHERE k.id = ?`).get(info.lastInsertRowid);
  res.status(201).json(zenginlestir([kayit])[0]);
});

function kampanyaGuncelle(user, id, govde) {
  const mevcut = db.prepare('SELECT id, skt_tarihi FROM kampanyalar WHERE id = ? AND (skt_sube_id IS NULL OR skt_sube_id = ?)').get(id, user.sube_id);
  if (!mevcut) return servisYaniti(404, { error: 'Kampanya bulunamadı' });
  if (mevcut.skt_tarihi) return servisYaniti(409, { error: 'SKT kampanyasının parti ve tarih bilgisi değiştirilemez.' });
  const hata = dogrula(govde);
  if (hata) return servisYaniti(400, { error: hata });
  db.prepare(
    `UPDATE kampanyalar SET ad=?, tip=?, hedef_tip=?, hedef_deger=?, indirim_yuzdesi=?, al_adet=?, ode_adet=?,
       baslangic=?, bitis=?, aktif=? WHERE id=?`
  ).run(...kayitDegerleri(govde), id);
  const kayit = db.prepare(`${LISTE_SQL} WHERE k.id = ?`).get(id);
  return servisYaniti(200, zenginlestir([kayit])[0]);
}

router.put('/:id', requireRole('admin', 'eczaci'), (req, res) => yanitla(res, kampanyaGuncelle(req.user, req.params.id, req.body)));

router.delete('/:id', requireRole('admin', 'eczaci'), (req, res) => {
  const info = db.prepare('DELETE FROM kampanyalar WHERE id = ? AND (skt_sube_id IS NULL OR skt_sube_id = ?)').run(req.params.id, req.user.sube_id);
  if (!info.changes) return res.status(404).json({ error: 'Kampanya bulunamadı' });
  res.status(204).end();
});

module.exports = router;
module.exports.servis = { kampanyaGuncelle };
