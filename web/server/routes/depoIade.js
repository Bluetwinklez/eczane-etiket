// Depoya iade: miadi yaklasan partiler, geldikleri depoya (tedarikci) gore gruplanir; secilenler iade edilir,
// stoktan duser, tedarikci carisine iade olarak islenir ve yazdirilabilir iade formu olusur.
const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { partiCikis } = require('../partiler');
const { yerelGun } = require('../zaman');
const GC = require('../geriCagirma');
const agirIs = require('../agirIs');
const { iadeBirimi } = require('../adayListeleri');
const { ayniIadeHareketi } = require('../faturaHareketi');
const geriAlma = require('../stokCikisiGeriAl').rotalar('iade');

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

// Partinin hangi depodan geldigi: partiyi acan mal kabul; yoksa ayni parti numarali; o da yoksa urunun son mal kabulu
function partiKaynagi(p, subeId) {
  const kendi = db
    .prepare(
      `SELECT mk.tedarikci_id, k.birim_maliyet, k.alis_fiyati, k.adet, k.mf FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
       WHERE k.ilac_id = ? AND k.parti_id = ? AND mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL ORDER BY mk.tarih DESC, mk.id DESC, k.id LIMIT 1`
    )
    .get(p.ilac_id, p.id, subeId);
  if (kendi) return { ...kendi, eslesme: 'parti' };
  const sorgu = db.prepare(
    `SELECT mk.tedarikci_id, k.birim_maliyet, k.alis_fiyati, k.adet, k.mf FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
     WHERE k.ilac_id = ? AND mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL ${p.parti_no ? 'AND k.parti_no = ?' : ''} ORDER BY mk.tarih DESC, mk.id DESC, k.id LIMIT 1`
  );
  const tam = p.parti_no ? sorgu.get(p.ilac_id, subeId, p.parti_no) : null;
  if (tam) return { ...tam, eslesme: 'parti' };
  const son = db
    .prepare(
      `SELECT mk.tedarikci_id, k.birim_maliyet, k.alis_fiyati, k.adet, k.mf FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
       WHERE k.ilac_id = ? AND mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL ORDER BY mk.tarih DESC, mk.id DESC, k.id LIMIT 1`
    )
    .get(p.ilac_id, subeId);
  return son ? { ...son, eslesme: 'son_alis' } : { tedarikci_id: null, birim_maliyet: null, eslesme: null };
}

router.get('/adaylar', async (req, res) => {
  const gun = Math.min(730, Math.max(1, Number(req.query.gun) || 120));
  const sinir = yerelGun(gun);
  const sonuc = await agirIs.calistir('depoIadeAdaylari', { subeId: req.user.sube_id, sinir, gun, bugun: yerelGun(), cagrilan: GC.cagrilanPartiKimlikleri(req.user.sube_id) });
  res.type('json').send(sonuc);
});

router.get('/', (req, res) => {
  res.json(
    db
      .prepare(
        `SELECT d.*, t.firma_adi, u.ad_soyad AS kullanici_adi, (SELECT ad_soyad FROM kullanicilar WHERE id = d.geri_alan_kullanici_id) AS geri_alan_adi, (SELECT SUM(adet) FROM depo_iade_kalemleri WHERE iade_id = d.id) AS adet
         FROM depo_iadeleri d LEFT JOIN tedarikciler t ON t.id = d.tedarikci_id LEFT JOIN kullanicilar u ON u.id = d.kullanici_id
         WHERE d.sube_id = ? ORDER BY d.tarih DESC, d.id DESC LIMIT 100`
      )
      .all(req.user.sube_id)
  );
});

router.get('/:id', (req, res) => {
  const d = db
    .prepare(
      `SELECT d.*, t.firma_adi, t.telefon AS tedarikci_telefon, t.vergi_no, s.ad AS sube_adi, s.adres AS sube_adres, s.telefon AS sube_telefon, u.ad_soyad AS kullanici_adi,
         (SELECT ad_soyad FROM kullanicilar WHERE id = d.geri_alan_kullanici_id) AS geri_alan_adi
       FROM depo_iadeleri d LEFT JOIN tedarikciler t ON t.id = d.tedarikci_id JOIN subeler s ON s.id = d.sube_id LEFT JOIN kullanicilar u ON u.id = d.kullanici_id
       WHERE d.id = ? AND d.sube_id = ?`
    )
    .get(Number(req.params.id), req.user.sube_id);
  if (!d) return res.status(404).json({ error: 'İade bulunamadı' });
  d.kalemler = db
    .prepare('SELECT k.*, i.ad, i.barkod FROM depo_iade_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id WHERE k.iade_id = ? ORDER BY i.ad')
    .all(d.id)
    .map((k) => ({ ...k, birim_maliyet: y2(k.birim_maliyet), tutar: y2(k.adet * k.birim_maliyet) }));
  res.json(d);
});

router.get('/:id/geri-al', geriAlma.onizle);
router.post('/:id/geri-al', geriAlma.uygula);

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
    const birim = k.birim_maliyet != null ? y2(Number(k.birim_maliyet)) : iadeBirimi(kaynak) ?? y2(p.alis_fiyati ?? 0);
    if (!Number.isFinite(birim) || birim < 0 || birim > 1e7) return res.status(400).json({ error: `${p.ad}: birim maliyet geçersiz` });
    hazir.push({ p, adet, birim });
  }
  const toplam = y2(hazir.reduce((t, h) => t + y2(h.adet * h.birim), 0));
  const depoAdi = tedarikciId ? db.prepare('SELECT firma_adi FROM tedarikciler WHERE id = ?').get(tedarikciId).firma_adi : 'depo';
  db.exec('BEGIN IMMEDIATE');
  try {
    if (belgeNo && db.prepare('SELECT 1 FROM depo_iadeleri WHERE sube_id = ? AND tedarikci_id IS ? AND trim(belge_no) = ? AND geri_alma_tarihi IS NULL')
      .get(sube, tedarikciId, belgeNo)) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Bu iade belgesi zaten kaydedilmiş' });
    }
    const iadeHareketi = tedarikciId && toplam > 0 ? ayniIadeHareketi(sube, tedarikciId, belgeNo) : null;
    if (iadeHareketi) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        error: `${iadeHareketi.belge_no} numaralı iade bu deponun hesabından zaten düşülmüş (iade faturası). İkinci kez düşmemek için kayıt yapılmadı; stoktan da düşecekseniz önce o faturada "Cari ters kayıt" yapıp yeniden deneyin.`,
        kod: 'iade_zaten_dusuldu', hareket_id: iadeHareketi.id
      });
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
      const cariId = db.prepare(
        `INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, odeme_sekli, aciklama, kullanici_id)
         VALUES (?, ?, 'odeme', ?, ?, ?, 'iade', ?, ?)`
      ).run(tedarikciId, sube, toplam, belgeNo || `IADE-${iadeId}`, yerelGun(), `Miadı yaklaşan ürün iadesi #${iadeId}`, req.user.id).lastInsertRowid;
      db.prepare('UPDATE depo_iadeleri SET cari_hareket_id = ? WHERE id = ?').run(cariId, iadeId);
    }
    db.exec('COMMIT');
    res.status(201).json({ id: iadeId, toplam });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'İade kaydedilemedi: ' + err.message });
  }
});

module.exports = router;
