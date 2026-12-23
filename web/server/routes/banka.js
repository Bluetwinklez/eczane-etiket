// Banka mutabakati: hesaplar, ekstre ice aktarma (CSV/TXT), hareket listesi, eslestirme ve aciklama
const express = require('express');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { ekstreAyristir } = require('../bankaEkstre');
const BM = require('../bankaMutabakat');
const BK = require('../bankaKayit');

const router = express.Router();
const y2 = (n) => Math.round(n * 100) / 100;
const GUN = /^\d{4}-\d{2}-\d{2}$/;

const hesapGetir = (req) => db.prepare('SELECT * FROM banka_hesaplari WHERE id = ? AND sube_id = ?').get(req.params.id, req.user.sube_id);
const hareketGetir = (req) => db.prepare('SELECT * FROM banka_hareketleri WHERE id = ? AND sube_id = ?').get(req.params.id, req.user.sube_id);

function hesapGovdesi(b) {
  const ad = typeof b.ad === 'string' ? b.ad.trim() : '';
  if (!ad || ad.length > 80) return { hata: 'Hesap adı 1-80 karakter olmalı' };
  if (b.iban != null && b.iban !== '' && typeof b.iban !== 'string') return { hata: 'IBAN TR ile başlayan 26 karakter olmalı' };
  const iban = b.iban ? b.iban.replace(/\s/g, '').toLocaleUpperCase('tr-TR') : null;
  if (iban && !/^TR\d{24}$/.test(iban)) return { hata: 'IBAN TR ile başlayan 26 karakter olmalı' };
  return { ad, iban, aktif: b.aktif === false || b.aktif === 0 ? 0 : 1 };
}

router.get('/hesaplar', (req, res) => {
  BM.kopuklariCoz(req.user.sube_id);
  res.json(
    db
      .prepare(
        `SELECT h.*, (SELECT COUNT(*) FROM banka_hareketleri WHERE hesap_id = h.id AND durum = 'bekliyor') AS bekleyen,
                (SELECT MAX(tarih) FROM banka_hareketleri WHERE hesap_id = h.id) AS son_tarih
         FROM banka_hesaplari h WHERE h.sube_id = ? ORDER BY h.aktif DESC, h.ad`
      )
      .all(req.user.sube_id)
  );
});

router.post('/hesaplar', (req, res) => {
  const g = hesapGovdesi(req.body || {});
  if (g.hata) return res.status(400).json({ error: g.hata });
  const id = db.prepare('INSERT INTO banka_hesaplari (sube_id, ad, iban, aktif) VALUES (?, ?, ?, ?)').run(req.user.sube_id, g.ad, g.iban, g.aktif).lastInsertRowid;
  res.status(201).json(db.prepare('SELECT * FROM banka_hesaplari WHERE id = ?').get(id));
});

router.put('/hesaplar/:id', (req, res) => {
  const h = hesapGetir(req);
  if (!h) return res.status(404).json({ error: 'Hesap bulunamadı' });
  const g = hesapGovdesi({ ...h, ...(req.body || {}) });
  if (g.hata) return res.status(400).json({ error: g.hata });
  db.prepare('UPDATE banka_hesaplari SET ad = ?, iban = ?, aktif = ? WHERE id = ?').run(g.ad, g.iban, g.aktif, h.id);
  res.json(db.prepare('SELECT * FROM banka_hesaplari WHERE id = ?').get(h.id));
});

// Ekstre: ayni dosya ikinci kez yuklenirse ayni satirlar eklenmez (tarih|tutar|aciklama|referans|sira anahtari)
router.post('/hesaplar/:id/ekstre', (req, res) => {
  const h = hesapGetir(req);
  if (!h) return res.status(404).json({ error: 'Hesap bulunamadı' });
  const icerik = (req.body || {}).icerik;
  if (typeof icerik !== 'string' || !icerik.trim()) return res.status(400).json({ error: 'Ekstre içeriği boş' });
  if (icerik.length > 5000000) return res.status(413).json({ error: 'Ekstre dosyası çok büyük (en fazla 5 MB)' });
  const r = ekstreAyristir(icerik);
  if (r.hata) return res.status(400).json({ error: r.hata });
  const ekle = db.prepare(
    `INSERT INTO banka_hareketleri (sube_id, hesap_id, tarih, aciklama, tutar, bakiye, referans, anahtar, kullanici_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(hesap_id, anahtar) DO NOTHING`
  );
  const sira = new Map();
  let eklenen = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const s of r.satirlar) {
      const temel = `${s.tarih}|${s.tutar.toFixed(2)}|${s.aciklama}|${s.referans || ''}`;
      const n = (sira.get(temel) || 0) + 1;
      sira.set(temel, n);
      eklenen += ekle.run(req.user.sube_id, h.id, s.tarih, s.aciklama || null, s.tutar, s.bakiye, s.referans, `${temel}|${n}`, req.user.id).changes;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  const otomatik = req.body.otomatik === false ? 0 : BM.otomatikEslestir(req.user.sube_id, h.id, req.user.id);
  res.status(201).json({ okunan: r.satirlar.length, eklenen, mevcut: r.satirlar.length - eklenen, atlanan: r.atlanan, otomatik_eslesen: otomatik });
});

router.get('/hesaplar/:id/hareketler', (req, res) => {
  const h = hesapGetir(req);
  if (!h) return res.status(404).json({ error: 'Hesap bulunamadı' });
  BM.kopuklariCoz(req.user.sube_id);
  const kosul = ['hesap_id = ?'];
  const p = [h.id];
  if (['bekliyor', 'eslesti', 'aciklandi'].includes(req.query.durum)) {
    kosul.push('durum = ?');
    p.push(req.query.durum);
  }
  if (GUN.test(req.query.bas || '')) {
    kosul.push('tarih >= ?');
    p.push(req.query.bas);
  }
  if (GUN.test(req.query.bit || '')) {
    kosul.push('tarih <= ?');
    p.push(req.query.bit);
  }
  const hareketler = db.prepare(`SELECT * FROM banka_hareketleri WHERE ${kosul.join(' AND ')} ORDER BY tarih DESC, id DESC LIMIT 2000`).all(...p);
  const o = db
    .prepare(
      `SELECT COUNT(*) AS adet,
              COALESCE(SUM(CASE WHEN durum = 'bekliyor' THEN 1 END), 0) AS bekleyen,
              COALESCE(SUM(CASE WHEN durum = 'bekliyor' AND tutar > 0 THEN tutar END), 0) AS bekleyen_giris,
              COALESCE(SUM(CASE WHEN durum = 'bekliyor' AND tutar < 0 THEN -tutar END), 0) AS bekleyen_cikis
       FROM banka_hareketleri WHERE hesap_id = ?`
    )
    .get(h.id);
  const son = db.prepare('SELECT bakiye, tarih FROM banka_hareketleri WHERE hesap_id = ? AND bakiye IS NOT NULL ORDER BY tarih DESC, id DESC LIMIT 1').get(h.id);
  res.json({
    hesap: h,
    hareketler,
    ozet: { adet: o.adet, bekleyen: o.bekleyen, bekleyen_giris: y2(o.bekleyen_giris), bekleyen_cikis: y2(o.bekleyen_cikis), son_bakiye: son ? son.bakiye : null, son_bakiye_tarihi: son ? son.tarih : null }
  });
});

router.post('/hesaplar/:id/otomatik', (req, res) => {
  const h = hesapGetir(req);
  if (!h) return res.status(404).json({ error: 'Hesap bulunamadı' });
  res.json({ eslesen: BM.otomatikEslestir(req.user.sube_id, h.id, req.user.id) });
});

router.get('/hareketler/:id/adaylar', (req, res) => {
  const h = hareketGetir(req);
  if (!h) return res.status(404).json({ error: 'Hareket bulunamadı' });
  res.json(BM.adaylar(req.user.sube_id, h));
});

router.post('/hareketler/:id/eslestir', (req, res) => {
  const h = hareketGetir(req);
  if (!h) return res.status(404).json({ error: 'Hareket bulunamadı' });
  if (h.durum !== 'bekliyor') return res.status(409).json({ error: 'Hareket zaten kapatılmış; önce geri alın' });
  const { tip, ref } = req.body || {};
  const aday = BM.adaylar(req.user.sube_id, h).find((a) => a.tip === tip && a.ref === String(ref));
  if (!aday) return res.status(400).json({ error: 'Bu kayıt hareketle eşleşmiyor ya da başka bir hareketle eşleştirilmiş' });
  if (!BM.eslesmeYaz(h.id, aday, req.user.id)) return res.status(409).json({ error: 'Hareket zaten kapatılmış; önce geri alın' });
  res.json(db.prepare('SELECT * FROM banka_hareketleri WHERE id = ?').get(h.id));
});

// Programda karsiligi olmayan hareket (banka masrafi, faiz, ortak cekimi): aciklama yazilip kapatilir
router.post('/hareketler/:id/acikla', (req, res) => {
  const h = hareketGetir(req);
  if (!h) return res.status(404).json({ error: 'Hareket bulunamadı' });
  if (h.durum !== 'bekliyor') return res.status(409).json({ error: 'Hareket zaten kapatılmış; önce geri alın' });
  const not = typeof (req.body || {}).not === 'string' ? req.body.not.trim() : '';
  if (!not || not.length > 200) return res.status(400).json({ error: 'Açıklama 1-200 karakter olmalı' });
  db.prepare("UPDATE banka_hareketleri SET durum = 'aciklandi', eslesme_tip = NULL, eslesme_ref = NULL, eslesme_notu = ?, kullanici_id = ? WHERE id = ?").run(not, req.user.id, h.id);
  res.json(db.prepare('SELECT * FROM banka_hareketleri WHERE id = ?').get(h.id));
});

// Kaydi olmayan cikis: hareketten gider ya da tedarikci odemesi olusturulur ve ayni islemde eslestirilir
const kayitYaniti = (is) => (req, res) => {
  try {
    is(req, res);
  } catch (err) {
    if (!err.ek) throw err;
    res.status(err.status).json({ error: err.message, ...err.ek });
  }
};
router.get('/hareketler/:id/kayit', kayitYaniti((req, res) => res.json(BK.kayitOnerisi(req.user.sube_id, req.params.id))));
router.post('/hareketler/:id/kayit', kayitYaniti((req, res) => res.status(201).json(BK.kayitOlustur(req.user, req.params.id, req.body))));

// Geri alma: hareketten olusturulmus kayit varsa durur; yalniz kullanici isterse o da kaldirilir
router.get('/hareketler/:id/geri-al', (req, res) => {
  const h = hareketGetir(req);
  if (!h) return res.status(404).json({ error: 'Hareket bulunamadı' });
  res.json(BK.geriAlmaBilgisi(req.user, h));
});
router.post('/hareketler/:id/geri-al', kayitYaniti((req, res) => res.json(BK.eslesmeyiGeriAl(req.user, req.params.id, req.body))));

// Yanlis yuklenen satir: yalnizca bekleyen hareket, yalnizca yonetici
router.delete('/hareketler/:id', requireRole('admin'), (req, res) => {
  const h = hareketGetir(req);
  if (!h) return res.status(404).json({ error: 'Hareket bulunamadı' });
  if (h.durum !== 'bekliyor') return res.status(409).json({ error: 'Kapatılmış hareket silinemez; önce geri alın' });
  db.prepare('DELETE FROM banka_hareketleri WHERE id = ?').run(h.id);
  res.json({ ok: true });
});

module.exports = router;
