// Fiyat listesi (depo / TITCK / firma Excel ya da CSV): barkodla eslesen urunlerin fiyat hareketlerini kaydeder,
// liste PSF'si satis fiyatindan farkli olanlari gosterir; secilenler satis fiyatina uygulanir (raf etiketi yeniden basilir).
const express = require('express');
const { db, ayarYaz } = require('../db');
const { requireRole } = require('../auth');
const { csvAyristir } = require('../csvIceAktar');
const { xlsxOku } = require('../xlsxOku');
const { sayiOku } = require('../ilacBilgi');
const { yerelSimdi } = require('../zaman');
const { fiyatHareketiYaz } = require('./ilacBilgi');
const { sadeBarkod } = require('../faturaEslesme');

const router = express.Router();
const yonetici = requireRole('admin', 'eczaci');

const anahtar = (m) =>
  String(m || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i').replace(/i̇/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .replace(/[^a-z0-9]/g, '');
const SUTUNLAR = {
  barkod: ['barkod', 'barcode', 'gtin', 'ean', 'urunbarkodu', 'ilacbarkodu', 'guncelbarkod'],
  psf: ['psf', 'perakendesatisfiyati', 'perakendefiyati', 'perakende', 'etiketfiyati'],
  depocu_fiyati: ['dsf', 'depocusatisfiyati', 'depocuyasatisfiyati', 'depocufiyati'],
  kamu_fiyati: ['kf', 'kamufiyati'],
  imalatci_fiyati: ['isf', 'imalatcisatisfiyati', 'imalatcifiyati']
};
function sutunBul(baslik) {
  const s = {};
  baslik.forEach((h, i) => {
    const k = anahtar(h);
    if (!k) return;
    for (const [alan, adlar] of Object.entries(SUTUNLAR)) {
      if (s[alan] !== undefined || (alan === 'psf' && k.includes('haric'))) continue; // etiket fiyatı KDV dahildir
      if (adlar.some((a) => k === a || (a.length >= 3 && k.startsWith(a)) || (a.length >= 12 && k.includes(a)))) s[alan] = i;
    }
  });
  return s;
}

// Tablo (satir dizisi) → { kayitlar: [{barkod, psf, ...}], sutunlar }
function listeyiCoz(tablo) {
  for (let bi = 0; bi < Math.min(20, tablo.length); bi++) {
    const s = sutunBul(tablo[bi]);
    const fiyatlar = Object.keys(s).filter((a) => a !== 'barkod');
    if (s.barkod === undefined || !fiyatlar.length) continue;
    const kayitlar = [];
    for (const r of tablo.slice(bi + 1)) {
      const barkod = String(r[s.barkod] || '').replace(/\D/g, '');
      if (!/^\d{8,14}$/.test(barkod)) continue;
      const k = { barkod };
      for (const a of fiyatlar) {
        const n = sayiOku(String(r[s[a]] ?? '').replace(/[^\d.,-]/g, ''));
        if (n != null && !Number.isNaN(n) && n > 0) k[a] = n;
      }
      if (Object.keys(k).length > 1) kayitlar.push(k);
    }
    return { kayitlar, sutunlar: ['barkod', ...fiyatlar] };
  }
  return { hata: 'Barkod ve fiyat (PSF / DSF / KF) sütunları bulunamadı' };
}

function tabloOku(tampon) {
  if (tampon.length > 4 && tampon.readUInt32LE(0) === 0x04034b50) {
    const sayfalar = xlsxOku(tampon);
    for (const s of sayfalar) {
      const c = listeyiCoz(s.satirlar.map((r) => r.map((h) => (h == null ? '' : String(h)))));
      if (!c.hata) return c;
    }
    return { hata: 'Excel dosyasında barkod ve fiyat sütunu bulunamadı' };
  }
  return listeyiCoz(csvAyristir(tampon.toString('utf8').replace(/^\uFEFF/, '')));
}

const yuvarla = (n) => Math.round(n * 100) / 100;

// Son fiyat hareketindeki PSF'si satis fiyatindan farkli urunler
function fiyatFarklari(sayfalama = null) {
  return db
    .prepare(
      `SELECT i.id, i.ad, i.barkod, i.satis_fiyati, h.psf AS liste_psf, h.tarih, h.kaynak
       FROM ilaclar i
       JOIN fiyat_hareketleri h ON h.id = (SELECT id FROM fiyat_hareketleri WHERE ilac_id = i.id AND psf IS NOT NULL ORDER BY tarih DESC, id DESC LIMIT 1)
       WHERE ABS(h.psf - i.satis_fiyati) >= 0.005
       ORDER BY i.ad, i.id${sayfalama ? ' LIMIT ? OFFSET ?' : ''}`
    )
    .all(...(sayfalama || []))
    .map((r) => ({ ...r, fark: yuvarla(r.liste_psf - r.satis_fiyati), yuzde: r.satis_fiyati > 0 ? Math.round(((r.liste_psf - r.satis_fiyati) / r.satis_fiyati) * 1000) / 10 : null }));
}

function uygula(idler) {
  const farklar = new Map(fiyatFarklari().map((f) => [f.id, f]));
  const gecmis = db.prepare('INSERT INTO fiyat_gecmisi (ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, ?, ?)');
  const guncelle = db.prepare('UPDATE ilaclar SET satis_fiyati = ? WHERE id = ?');
  const uygulanan = [];
  const kayitlar = []; // "Geri al" icin fiyat_gecmisi satirlari
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const id of idler) {
      const f = farklar.get(Number(id));
      if (!f) continue;
      guncelle.run(f.liste_psf, f.id);
      kayitlar.push(Number(gecmis.run(f.id, f.satis_fiyati, f.liste_psf).lastInsertRowid));
      uygulanan.push(f.id);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { uygulanan, kayitlar };
}

// Az once uygulanan fiyatlari eskisine dondurur. Yalniz fiyati hala o islemin yazdigi fiyat olan ve sonrasinda
// baska fiyat kaydi olmayan urunlere dokunur; bir gunden eski kayit geri alinmaz (acik kalmis sayfa).
// alislar: yuzdelik toplu fiyatin degistirdigi alis fiyatlari [{ id, eski, yeni }]. Alisin gecmis tablosu yoktur;
// yalniz alisi hala "yeni" olan urun "eski"ye doner.
function geriAl(kayitlar, alislar = []) {
  const oku = db.prepare(
    `SELECT g.ilac_id, g.eski_fiyat, g.yeni_fiyat FROM fiyat_gecmisi g JOIN ilaclar i ON i.id = g.ilac_id
     WHERE g.id = ? AND g.tarih >= datetime('now', '-1 day') AND ABS(i.satis_fiyati - g.yeni_fiyat) < 0.005
       AND NOT EXISTS (SELECT 1 FROM fiyat_gecmisi s WHERE s.ilac_id = g.ilac_id AND s.id > g.id)`
  );
  const gecmis = db.prepare('INSERT INTO fiyat_gecmisi (ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, ?, ?)');
  const guncelle = db.prepare('UPDATE ilaclar SET satis_fiyati = ? WHERE id = ?');
  const urunu = db.prepare('SELECT ilac_id FROM fiyat_gecmisi WHERE id = ?');
  const alisGuncelle = db.prepare('UPDATE ilaclar SET alis_fiyati = ? WHERE id = ? AND ABS(alis_fiyati - ?) < 0.005');
  const donen = new Set();
  const atlanan = new Set();
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const id of new Set(kayitlar)) {
      const k = oku.get(id);
      if (!k) {
        atlanan.add(urunu.get(id)?.ilac_id ?? `kayit-${id}`);
        continue;
      }
      guncelle.run(k.eski_fiyat, k.ilac_id);
      gecmis.run(k.ilac_id, k.yeni_fiyat, k.eski_fiyat);
      donen.add(k.ilac_id);
    }
    for (const a of alislar) (alisGuncelle.run(a.eski, a.id, a.yeni).changes ? donen : atlanan).add(a.id);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { geri_alinan: [...donen], atlanan: atlanan.size };
}

router.get('/farklar', (req, res) => {
  const offset = Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number.parseInt(req.query.offset, 10) || 0));
  const sayfalama = req.query.limit === undefined ? null : [100, offset];
  res.json(fiyatFarklari(sayfalama));
});

router.post('/yukle', yonetici, express.raw({ type: 'application/octet-stream', limit: '30mb' }), (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Dosya gönderilmedi' });
  let c;
  try {
    c = tabloOku(req.body);
  } catch (err) {
    return res.status(400).json({ error: 'Dosya okunamadı: ' + err.message });
  }
  if (c.hata) return res.status(400).json({ error: c.hata });
  const barkodla = db.prepare('SELECT id FROM ilaclar WHERE barkod = ?');
  const tarih = yerelSimdi().toISOString().slice(0, 10);
  const alanlar = ['depocu_fiyati', 'kamu_fiyati', 'imalatci_fiyati', 'psf'];
  const listeFiyati = db.prepare(`INSERT INTO liste_fiyatlari (barkod, psf, tarih) VALUES (?, ?, ?)
    ON CONFLICT(barkod) DO UPDATE SET psf = excluded.psf, tarih = excluded.tarih`);
  let eslesen = 0;
  let degisen = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const k of c.kayitlar) {
      if (k.psf > 0 && k.psf <= 1e7) listeFiyati.run(sadeBarkod(k.barkod), k.psf, tarih);
      const ilac = barkodla.get(k.barkod);
      if (!ilac) continue;
      eslesen++;
      db.prepare('INSERT OR IGNORE INTO ilac_bilgi (ilac_id) VALUES (?)').run(ilac.id);
      const set = alanlar.filter((a) => k[a] != null && a !== 'psf');
      if (set.length) db.prepare(`UPDATE ilac_bilgi SET ${set.map((a) => `${a} = ?`).join(', ')}, guncelleme = datetime('now') WHERE ilac_id = ?`).run(...set.map((a) => k[a]), ilac.id);
      if (fiyatHareketiYaz(ilac.id, k, tarih, 'fiyat listesi')) degisen++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'Liste kaydedilemedi: ' + err.message });
  }
  if (c.kayitlar.some((k) => k.psf > 0)) {
    ayarYaz('fiyat_listesi_yuklenme', tarih);
    setImmediate(() => {
      try {
        require('./faturalar').bekleyenleriTamamla(req.app, { zorla: true });
      } catch (err) {
        console.error('Bekleyen faturalar yeniden denenemedi', err.code || '');
      }
    });
  }
  const uygulanan = req.query.otomatik === '1' ? uygula(fiyatFarklari().map((f) => f.id)).uygulanan : [];
  res.json({ satir: c.kayitlar.length, eslesen, degisen, sutunlar: c.sutunlar, uygulanan, farklar: fiyatFarklari() });
});

router.post('/uygula', yonetici, (req, res) => {
  const idler = Array.isArray(req.body && req.body.idler) ? req.body.idler.map(Number).filter((n) => n > 0) : [];
  if (!idler.length) return res.status(400).json({ error: 'Ürün seçin' });
  res.json(uygula(idler));
});

router.post('/geri-al', yonetici, (req, res) => {
  const kayitlar = Array.isArray(req.body && req.body.kayitlar) ? req.body.kayitlar.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0) : [];
  const fiyatMi = (n) => typeof n === 'number' && n >= 0 && n <= 1e7;
  const alislar = (Array.isArray(req.body && req.body.alislar) ? req.body.alislar : [])
    .filter((a) => a && Number.isSafeInteger(a.id) && a.id > 0 && fiyatMi(a.eski) && fiyatMi(a.yeni));
  if (!kayitlar.length && !alislar.length) return res.status(400).json({ error: 'Geri alınacak kayıt yok' });
  res.json(geriAl(kayitlar, alislar));
});

// ---- Ileri tarihli fiyat: yeni fiyat belirtilen gun satis fiyatina kendiliginden gecer ----
const TARIH = require('../zaman').GUN_DENETIMI;
const bugunYerel = () => yerelSimdi().toISOString().slice(0, 10);

function ileriFiyatlariUygula(bugun = bugunYerel()) {
  const vadesi = db
    .prepare(
      `SELECT f.id, f.ilac_id, f.yeni_fiyat, i.satis_fiyati FROM ileri_fiyatlar f JOIN ilaclar i ON i.id = f.ilac_id
       WHERE f.durum = 'bekliyor' AND f.gecerlilik_tarihi <= ? ORDER BY f.gecerlilik_tarihi, f.id`
    )
    .all(bugun);
  if (!vadesi.length) return 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const f of vadesi) {
      if (Math.abs(f.yeni_fiyat - f.satis_fiyati) >= 0.005) {
        db.prepare('UPDATE ilaclar SET satis_fiyati = ? WHERE id = ?').run(f.yeni_fiyat, f.ilac_id);
        db.prepare('INSERT INTO fiyat_gecmisi (ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, ?, ?)').run(f.ilac_id, f.satis_fiyati, f.yeni_fiyat);
      }
      db.prepare("UPDATE ileri_fiyatlar SET durum = 'uygulandi', uygulama_zamani = datetime('now') WHERE id = ?").run(f.id);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return vadesi.length;
}

function ileriFiyatEkle(ilacId, yeniFiyat, tarih, kaynak, kullaniciId) {
  // Ayni urunun bekleyen eski plani yenisiyle degisir
  db.prepare("UPDATE ileri_fiyatlar SET durum = 'iptal' WHERE ilac_id = ? AND durum = 'bekliyor'").run(ilacId);
  return db
    .prepare('INSERT INTO ileri_fiyatlar (ilac_id, yeni_fiyat, gecerlilik_tarihi, kaynak, kullanici_id) VALUES (?, ?, ?, ?, ?)')
    .run(ilacId, yeniFiyat, tarih, kaynak, kullaniciId).lastInsertRowid;
}

function ileriListe() {
  return db
    .prepare(
      `SELECT f.id, f.ilac_id, i.ad, i.barkod, i.satis_fiyati AS mevcut_fiyat, f.yeni_fiyat, f.gecerlilik_tarihi, f.kaynak
       FROM ileri_fiyatlar f JOIN ilaclar i ON i.id = f.ilac_id
       WHERE f.durum = 'bekliyor' ORDER BY f.gecerlilik_tarihi, i.ad`
    )
    .all()
    .map((r) => ({
      ...r,
      fark: yuvarla(r.yeni_fiyat - r.mevcut_fiyat),
      yuzde: r.mevcut_fiyat > 0 ? Math.round(((r.yeni_fiyat - r.mevcut_fiyat) / r.mevcut_fiyat) * 1000) / 10 : null
    }));
}

router.get('/ileri', (req, res) => {
  ileriFiyatlariUygula();
  res.json(ileriListe());
});

// Fiyat listesindeki farklari ileri bir tarihte uygula (ornegin zam gunu)
router.post('/planla', yonetici, (req, res) => {
  const idler = Array.isArray(req.body && req.body.idler) ? req.body.idler.map(Number).filter((n) => n > 0) : [];
  const tarih = String((req.body && req.body.tarih) || '');
  if (!idler.length) return res.status(400).json({ error: 'Ürün seçin' });
  if (!TARIH.test(tarih)) return res.status(400).json({ error: 'Geçerlilik tarihi geçersiz' });
  if (tarih <= bugunYerel()) return res.json({ ...uygula(idler), planlanan: 0 });
  const farklar = new Map(fiyatFarklari().map((f) => [f.id, f]));
  let planlanan = 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const id of idler) {
      const f = farklar.get(id);
      if (!f) continue;
      ileriFiyatEkle(f.id, f.liste_psf, tarih, 'fiyat listesi', req.user.id);
      planlanan++;
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.json({ uygulanan: [], planlanan });
});

// Tek urun icin elle ileri tarihli fiyat
router.post('/ileri', yonetici, (req, res) => {
  const ilacId = Number(req.body && req.body.ilac_id);
  const fiyat = Number(req.body && req.body.yeni_fiyat);
  const tarih = String((req.body && req.body.tarih) || '');
  if (!db.prepare('SELECT 1 FROM ilaclar WHERE id = ?').get(ilacId)) return res.status(404).json({ error: 'Ürün bulunamadı' });
  if (!(fiyat > 0) || fiyat > 1e7) return res.status(400).json({ error: 'Fiyat geçersiz' });
  if (!TARIH.test(tarih) || tarih <= bugunYerel()) return res.status(400).json({ error: 'Geçerlilik tarihi yarından sonra olmalı' });
  const id = ileriFiyatEkle(ilacId, yuvarla(fiyat), tarih, 'elle', req.user.id);
  res.status(201).json({ id });
});

router.delete('/ileri/:id', yonetici, (req, res) => {
  const r = db.prepare("UPDATE ileri_fiyatlar SET durum = 'iptal' WHERE id = ? AND durum = 'bekliyor'").run(req.params.id);
  if (!r.changes) return res.status(404).json({ error: 'Bekleyen fiyat bulunamadı' });
  res.json({ ok: true });
});

module.exports = router;
module.exports.fiyatFarklari = fiyatFarklari;
module.exports.ileriFiyatlariUygula = ileriFiyatlariUygula;
