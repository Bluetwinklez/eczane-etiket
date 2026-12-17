const express = require('express');
const { db } = require('../db');
const { sqlTurkceKucuk } = require('../aramaMetni');
const { partiGiris, partiCikis } = require('../partiler');
const { subeErisimi } = require('../subeErisim');
const { rafOkumasiCoz } = require('../public/mobil/gs1.js');
const { sktDurumu } = require('../sayimKarsilastir');
const { gecerliGun, yerelGun } = require('../zaman');
const { gtinAnahtar } = require('../its');
const { itsListesiCoz } = require('./its');
const { sendCsv } = require('../export');
const { URUN_TIPLERI, URUN_SINIRLARI: SINIRLAR } = require('../sabitler');

const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function sayimGetir(id, req) {
  const sayim = db
    .prepare(
      `SELECT s.*, u.ad_soyad AS kullanici_adi, sb.ad AS sube_adi, o.ad_soyad AS onaylayan_adi
       FROM sayimlar s
       LEFT JOIN kullanicilar u ON u.id = s.kullanici_id
       LEFT JOIN kullanicilar o ON o.id = s.onaylayan_id
       LEFT JOIN subeler sb ON sb.id = s.sube_id
       WHERE s.id = ?`
    )
    .get(id);
  return subeErisimi(req, sayim) ? sayim : null;
}

// Urun sayildiktan sonra olan net stok hareketi (giris arti, cikis eksi). Sayim surerken satis ya da mal kabul
// yapilirsa sayilan adet eskimis olur; beklenen stok = sayilan + bu net hareket.
const SONRAKI_NET = `COALESCE((SELECT SUM(CASE WHEN h.tip = 'giris' THEN h.adet ELSE -h.adet END) FROM stok_hareketleri h
  WHERE h.ilac_id = ? AND h.sube_id = ? AND h.id > ?), 0)`;
const sonrakiNet = (ilacId, subeId, sinir) => (sinir == null ? 0 : db.prepare(`SELECT ${SONRAKI_NET} AS n`).get(ilacId, subeId, sinir).n);
const sonHareket = () => db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM stok_hareketleri').get().id;

function sktIncelemesiGerekli(sayimId, bugun = yerelGun()) {
  const tarihler = db.prepare('SELECT DISTINCT skt FROM sayim_karekodlari WHERE sayim_id = ? AND ilac_id IS NOT NULL').iterate(sayimId);
  for (const { skt } of tarihler) {
    if (!gecerliGun(skt) || sktDurumu(skt, bugun) !== 'iyi') return true;
  }
  return false;
}

// Kapsam: { kategori } veya { urun_tipi } ya da bos (tum urunler)
function kapsamSorgusu(sayim) {
  const kapsam = sayim.kapsam ? JSON.parse(sayim.kapsam) : {};
  let sql = `
    SELECT i.id, i.ad, i.barkod, i.kategori, i.urun_tipi, i.alis_fiyati, COALESCE(st.stok, 0) AS sistem_stok,
           k.sayilan, k.fark AS kayitli_fark, k.sistem_stok AS kapanis_stok, k.sonraki_hareket AS kapanis_sonraki,
           CASE WHEN k.hareket_sinir IS NULL THEN 0 ELSE COALESCE((SELECT SUM(CASE WHEN h.tip = 'giris' THEN h.adet ELSE -h.adet END)
             FROM stok_hareketleri h WHERE h.ilac_id = i.id AND h.sube_id = ? AND h.id > k.hareket_sinir), 0) END AS sonraki
    FROM ilaclar i
    LEFT JOIN ilac_stok st ON st.ilac_id = i.id AND st.sube_id = ?
    LEFT JOIN sayim_kalemleri k ON k.ilac_id = i.id AND k.sayim_id = ?
    WHERE 1=1`;
  const params = [sayim.sube_id, sayim.sube_id, sayim.id];
  if (kapsam.kategori) {
    sql += ' AND i.kategori = ?';
    params.push(kapsam.kategori);
  }
  if (kapsam.urun_tipi) {
    sql += ' AND i.urun_tipi = ?';
    params.push(kapsam.urun_tipi);
  }
  return { sql, params };
}

router.get('/', (req, res) => {
  let sql = `
    SELECT s.id, s.sube_id, s.kullanici_id, s.durum, s.kapsam, s.aciklama, s.baslangic, s.bitis, s.tur, u.ad_soyad AS kullanici_adi,
           (SELECT COUNT(*) FROM sayim_kalemleri k WHERE k.sayim_id = s.id) AS sayilan_urun,
           (SELECT COUNT(*) FROM sayim_kalemleri k WHERE k.sayim_id = s.id AND k.fark != 0) AS farkli_urun,
           (SELECT COALESCE(SUM(k.fark * i.alis_fiyati), 0) FROM sayim_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id
             WHERE k.sayim_id = s.id) AS fark_degeri
    FROM sayimlar s
    LEFT JOIN kullanicilar u ON u.id = s.kullanici_id
    WHERE 1=1`;
  const sube = req.user.rol === 'admin' && req.query.sube_id ? Number(req.query.sube_id) : req.user.sube_id;
  sql += ' AND s.sube_id = ?';
  const params = [sube];
  sql += ' ORDER BY s.id DESC LIMIT 100';
  res.json(db.prepare(sql).all(...params));
});

router.post('/', (req, res) => {
  if (req.body !== undefined && !duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const b = req.body || {};
  const acik = db.prepare("SELECT id FROM sayimlar WHERE sube_id = ? AND durum = 'acik'").get(req.user.sube_id);
  if (acik) return res.status(409).json({ error: `Bu şubede zaten açık bir sayım var (#${acik.id})` });

  const tur = b.tur ?? 'adet';
  if (!['adet', 'karekod'].includes(tur)) return res.status(400).json({ error: 'Geçersiz sayım türü' });
  const kapsam = {};
  if (b.kategori != null && b.kategori !== '') {
    if (typeof b.kategori !== 'string' || b.kategori.length > 100) return res.status(400).json({ error: 'Kategori geçersiz' });
    kapsam.kategori = b.kategori.trim();
  }
  if (b.urun_tipi) {
    if (!Object.prototype.hasOwnProperty.call(URUN_TIPLERI, b.urun_tipi)) {
      return res.status(400).json({ error: 'Geçersiz ürün tipi' });
    }
    kapsam.urun_tipi = b.urun_tipi;
  }
  const aciklama = b.aciklama;
  if (aciklama != null && (typeof aciklama !== 'string' || aciklama.length > 500)) {
    return res.status(400).json({ error: 'Açıklama en fazla 500 karakter olabilir' });
  }
  const info = db
    .prepare('INSERT INTO sayimlar (sube_id, kullanici_id, kapsam, aciklama, tur) VALUES (?, ?, ?, ?, ?)')
    .run(req.user.sube_id, req.user.id, Object.keys(kapsam).length ? JSON.stringify(kapsam) : null, aciklama?.trim() || null, tur);
  res.status(201).json(db.prepare('SELECT * FROM sayimlar WHERE id = ?').get(info.lastInsertRowid));
});

router.get('/:id', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const temel = kapsamSorgusu(sayim);
  const kapali = sayim.durum === 'tamamlandi';
  const sayfali = req.query.limit !== undefined;
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
  const filtre = q ? ` AND (instr(${sqlTurkceKucuk('i.ad')},?)>0 OR instr(i.barkod,?)>0)` : '';
  const filtreParametreleri = q ? [q.toLocaleLowerCase('tr-TR'), q] : [];
  const gorunenSql = temel.sql + (kapali ? ' AND k.sayilan IS NOT NULL' : '') + filtre;
  const gorunenParametreler = [...temel.params, ...filtreParametreleri];
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 100));
  const offset = Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number.parseInt(req.query.offset, 10) || 0));
  const urunler = db.prepare(gorunenSql + ' ORDER BY i.ad COLLATE NOCASE, i.id' + (sayfali ? ' LIMIT ? OFFSET ?' : ''))
    .all(...gorunenParametreler, ...(sayfali ? [limit, offset] : [])).map((u) => {
    // Acik sayimda fark guncel stoga gore; tamamlanmista kapanistaki kayda gore
    // Sayildiktan sonraki satis/giris hesaba katilir: fark = (sayilan + sonraki hareket) - sistem
    const fark = sayim.durum === 'tamamlandi' ? u.kayitli_fark : u.sayilan == null ? null : Math.max(0, u.sayilan + u.sonraki) - u.sistem_stok;
    return { ...u, sonraki: kapali ? u.kapanis_sonraki ?? 0 : u.sonraki, kapanis_sonraki: undefined, fark, fark_degeri: fark == null ? null : Math.round(fark * u.alis_fiyati * 100) / 100 };
  });
  const fark = kapali ? 'kayitli_fark' : '(MAX(0, sayilan + sonraki) - sistem_stok)';
  const ozet = db.prepare(`
    SELECT COUNT(*) AS toplam_urun, COUNT(sayilan) AS sayilan_urun,
           COALESCE(SUM(${fark}>0),0) AS fazla, COALESCE(SUM(${fark}<0),0) AS eksik,
           ROUND(COALESCE(SUM(ROUND(${fark}*alis_fiyati,2)),0),2) AS fark_degeri
    FROM (${temel.sql})`
  ).get(...temel.params);
  const toplam = sayfali ? db.prepare(`SELECT COUNT(*) AS n FROM (${gorunenSql})`).get(...gorunenParametreler).n : urunler.length;
  const sktInceleme = sayim.durum === 'acik' && sktIncelemesiGerekli(sayim.id);
  res.json({ ...sayim, its_stok_listesi: undefined, its_listesi_var: Boolean(sayim.its_stok_listesi), kapsam: sayim.kapsam ? JSON.parse(sayim.kapsam) : null, urunler, ozet, toplam, skt_inceleme: sktInceleme });
});

router.put('/:id/karekod', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  const giris = req.body.karekodlar;
  if (!Array.isArray(giris) || !giris.length || giris.length > 500 ||
      giris.some((k) => typeof k !== 'string' || !k.length || k.length > 240)) {
    return res.status(400).json({ error: 'En fazla 500 karekod içeren bir liste gönderin' });
  }
  const okumalar = giris.map(rafOkumasiCoz);
  if (okumalar.some((o) => o.hata === 'skt_belirsiz')) {
    return res.status(400).json({ error: 'Karekoddaki tarih eksik veya geçersiz. Kutuyu kontrol edin.', kod: 'SKT_BELIRSIZ' });
  }
  const kodlar = okumalar.map((o) => o.karekod);
  if (kodlar.some((k) => !k?.seri_no)) return res.status(400).json({ error: 'Seri numaralı ilaç karekodu gerekli' });
  const kapali = sayim.durum !== 'acik';
  if (kapali) return res.status(409).json({ error: 'Sayım kapanmış' });
  const { sql, params } = kapsamSorgusu(sayim);
  const ilacBul = db.prepare(sql + " AND ltrim(i.barkod, '0') = ? ORDER BY i.id LIMIT 1");
  const hazir = kodlar.map((k) => ({ ...k, gtin: gtinAnahtar(k.gtin) })).map((k) => ({ ...k, ilac: ilacBul.get(...params, k.gtin) }));
  if (hazir.some((k) => !k.ilac)) return res.status(400).json({ error: 'Ürün bu sayımın kapsamında değil veya katalogda yok' });

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT durum FROM sayimlar WHERE id = ?').get(sayim.id)?.durum !== 'acik') {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Sayım kapanmış' });
    }
    const ekle = db.prepare(`INSERT INTO sayim_karekodlari (sayim_id, gtin, seri_no, parti_no, skt, ilac_id, kullanici_id)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(sayim_id, gtin, seri_no) DO NOTHING`);
    const sinir = sonHareket();
    const artir = db.prepare(`INSERT INTO sayim_kalemleri (sayim_id, ilac_id, sayilan, hareket_sinir) VALUES (?, ?, 1, ?)
      ON CONFLICT(sayim_id, ilac_id) DO UPDATE SET sayilan = sayilan + 1, hareket_sinir = excluded.hareket_sinir RETURNING sayilan`);
    const oku = db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?');
    const sonuclar = hazir.map((k) => {
      const yeni = Boolean(ekle.run(sayim.id, k.gtin, k.seri_no, k.parti_no, k.skt, k.ilac.id, req.user.id).changes);
      const kSatir = yeni ? artir.get(sayim.id, k.ilac.id, sinir) : oku.get(sayim.id, k.ilac.id);
      return { ilac_id: k.ilac.id, ilac_adi: k.ilac.ad, skt: k.skt, sayilan: kSatir?.sayilan ?? 0, zaten_sayildi: !yeni };
    });
    db.prepare("UPDATE sayimlar SET tur = 'karekod' WHERE id = ?").run(sayim.id);
    db.exec('COMMIT');
    res.json({ eklenen: sonuclar.filter((k) => !k.zaten_sayildi).length, zaten_sayildi: sonuclar.filter((k) => k.zaten_sayildi).length, sonuclar });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

const ITS_DURUMLARI = { eslesen: 'Eşleşen', rafta_var: 'Rafta var, İTS’de yok', its_var: 'İTS’de var, rafta yok' };

function seriKarsilastir(sayim, liste) {
  const { sql, params } = kapsamSorgusu(sayim);
  const katalog = new Map(db.prepare(sql + ' AND i.barkod IS NOT NULL').all(...params).map((u) => [gtinAnahtar(u.barkod), u.ad]));
  const raf = db.prepare('SELECT gtin, seri_no, parti_no, skt FROM sayim_karekodlari WHERE sayim_id = ? ORDER BY id').all(sayim.id);
  const anahtar = (k) => JSON.stringify([k.gtin, k.seri_no]);
  const its = new Map(liste.filter((k) => !sayim.kapsam || katalog.has(k.gtin)).map((k) => [anahtar(k), k]));
  const sonuc = { eslesen: [], rafta_var: [], its_var: [], kapsam_disi: liste.length - its.size };
  for (const k of raf) {
    const durum = its.delete(anahtar(k)) ? 'eslesen' : 'rafta_var';
    sonuc[durum].push({ ...k, ilac_adi: katalog.get(k.gtin) || null });
  }
  for (const k of its.values()) sonuc.its_var.push({ ...k, ilac_adi: katalog.get(k.gtin) || null });
  return sonuc;
}

router.post('/:id/its-karsilastir', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.tur !== 'karekod' || sayim.durum === 'iptal') return res.status(400).json({ error: 'Karşılaştırma için geçerli bir karekod sayımı gerekli' });
  if (typeof req.body.metin !== 'string') return res.status(400).json({ error: 'İTS stok dosyası gerekli' });
  const cozum = itsListesiCoz(req.body.metin, { seriGerekli: true });
  if (cozum.hata) return res.status(400).json({ error: cozum.hata });
  db.prepare('UPDATE sayimlar SET its_stok_listesi = ? WHERE id = ?').run(JSON.stringify(cozum.kodlar), sayim.id);
  res.json(seriKarsilastir(sayim, cozum.kodlar));
});

router.get('/:id/its-karsilastir', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (!sayim.its_stok_listesi || sayim.durum === 'iptal') return res.status(404).json({ error: 'Karşılaştırma dosyası bulunamadı' });
  const sonuc = seriKarsilastir(sayim, JSON.parse(sayim.its_stok_listesi));
  if (req.query.format !== 'csv') return res.json(sonuc);
  const csvMetni = (v) => /^[\s]*[=+@-]/.test(v || '') ? "'" + v : v;
  const satirlar = Object.entries(ITS_DURUMLARI).flatMap(([alan, durum]) => sonuc[alan].map((k) => ({
    ...k, durum, ilac_adi: csvMetni(k.ilac_adi), seri_no: csvMetni(k.seri_no), parti_no: csvMetni(k.parti_no)
  })));
  sendCsv(res, `sayim-its-${sayim.id}.csv`, satirlar, [
    { alan: 'durum', baslik: 'Durum' }, { alan: 'ilac_adi', baslik: 'Ürün' }, { alan: 'gtin', baslik: 'GTIN' },
    { alan: 'seri_no', baslik: 'Seri no' }, { alan: 'parti_no', baslik: 'Parti no' }, { alan: 'skt', baslik: 'SKT' }
  ]);
});

// Sayilan adedi yazar; arti: true ise mevcut sayima ekler (barkod okutma)
router.put('/:id/kalemler', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(400).json({ error: 'Sayım kapanmış' });

  const hamIlacId = req.body.ilac_id;
  const ilacId = typeof hamIlacId === 'number' || typeof hamIlacId === 'string' ? Number(hamIlacId) : NaN;
  if (!Number.isSafeInteger(ilacId) || ilacId <= 0) return res.status(400).json({ error: 'Ürün seçimi geçersiz' });
  const kapsam = kapsamSorgusu(sayim);
  if (!db.prepare(kapsam.sql + ' AND i.id=?').get(...kapsam.params, ilacId)) {
    return res.status(400).json({ error: 'Ürün bu sayımın kapsamında değil' });
  }
  if (db.prepare('SELECT 1 FROM sayim_karekodlari WHERE sayim_id = ? AND ilac_id = ? LIMIT 1').get(sayim.id, ilacId)) {
    return res.status(409).json({ error: 'Seri numarasıyla sayılmış ürünü karekodla okutun' });
  }
  if (req.body.sayilan === null || req.body.sayilan === '') {
    db.prepare('DELETE FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').run(sayim.id, ilacId);
    return res.json({ ilac_id: ilacId, sayilan: null });
  }
  const sayilan = req.body.sayilan;
  const miktar = typeof sayilan === 'number' || (typeof sayilan === 'string' && sayilan.trim() !== '') ? Number(sayilan) : NaN;
  if (!Number.isInteger(miktar) || miktar < 0) return res.status(400).json({ error: 'Sayılan adet 0 veya pozitif tam sayı olmalı' });
  // Adet kutusuna yanlislikla barkod okutulursa (13 haneli sayi) stok trilyonlara cekilmesin
  const onceki = req.body.arti ? db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId)?.sayilan || 0 : 0;
  if (miktar + onceki > SINIRLAR.EN_BUYUK_ADET) {
    return res.status(400).json({ error: `Sayılan adet en fazla ${SINIRLAR.EN_BUYUK_ADET.toLocaleString('tr-TR')} olabilir. Adet kutusuna barkod okutmuş olabilirsiniz.` });
  }

  // Sayilan adet o anki rafi gosterir: sonraki stok hareketleri bu andan itibaren izlenir
  const sinir = sonHareket();
  if (req.body.arti) {
    db.prepare(
      `INSERT INTO sayim_kalemleri (sayim_id, ilac_id, sayilan, hareket_sinir) VALUES (?, ?, ?, ?)
       ON CONFLICT(sayim_id, ilac_id) DO UPDATE SET sayilan = sayilan + excluded.sayilan, hareket_sinir = excluded.hareket_sinir`
    ).run(sayim.id, ilacId, miktar, sinir);
  } else {
    db.prepare(
      `INSERT INTO sayim_kalemleri (sayim_id, ilac_id, sayilan, hareket_sinir) VALUES (?, ?, ?, ?)
       ON CONFLICT(sayim_id, ilac_id) DO UPDATE SET sayilan = excluded.sayilan, hareket_sinir = excluded.hareket_sinir`
    ).run(sayim.id, ilacId, miktar, sinir);
  }
  const k = db.prepare('SELECT sayilan FROM sayim_kalemleri WHERE sayim_id = ? AND ilac_id = ?').get(sayim.id, ilacId);
  // Telefonla sayimda renkli uyari icin: bu subedeki en yakin SKT (stokta olan partiler)
  const p = db.prepare('SELECT MIN(skt) AS skt FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 AND skt IS NOT NULL').get(ilacId, sayim.sube_id);
  res.json({ ilac_id: ilacId, sayilan: k.sayilan, en_yakin_skt: p ? p.skt : null });
});

// Yalnizca sayilan urunler duzeltilir; fark tamamlama anindaki stoga gore hesaplanir
router.post('/:id/tamamla', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(400).json({ error: 'Sayım zaten kapanmış' });

  const kalemler = db.prepare('SELECT * FROM sayim_kalemleri WHERE sayim_id = ?').all(sayim.id);
  if (!kalemler.length) return res.status(400).json({ error: 'Hiç ürün sayılmamış' });

  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare("SELECT 1 FROM sayim_bolumleri WHERE sayim_id = ? AND paket_surumu IS NOT NULL AND durum != 'bitti' LIMIT 1").get(sayim.id)) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Stok güncellemesinden önce bekleyen rafları kapatın.', kod: 'RAF_ACIK' });
    }
    if (req.body?.skt_incelendi !== true && sktIncelemesiGerekli(sayim.id)) {
      db.exec('ROLLBACK');
      return res.status(409).json({ error: 'Stok güncellemesinden önce SKT uyarılarını ve kullanılabilir adedi inceleyin.', kod: 'SKT_INCELEME' });
    }
    const stokOku = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?');
    for (const k of kalemler) {
      const sistem = (stokOku.get(k.ilac_id, sayim.sube_id) || { stok: 0 }).stok;
      // Urun sayildiktan sonra satis ya da giris olduysa sayilan adet eskidir: stok sayilana degil,
      // sayilan + sonraki net harekete cekilir (yoksa sayimdan sonra satilan kutular stoga geri eklenirdi)
      const sonraki = sonrakiNet(k.ilac_id, sayim.sube_id, k.hareket_sinir);
      const beklenen = Math.max(0, k.sayilan + sonraki);
      const fark = beklenen - sistem;
      db.prepare('UPDATE sayim_kalemleri SET sistem_stok = ?, fark = ?, sonraki_hareket = ? WHERE id = ?').run(sistem, fark, sonraki, k.id);
      if (fark === 0) continue;
      db.prepare(
        `INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)
         ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = excluded.stok`
      ).run(k.ilac_id, sayim.sube_id, beklenen);
      if (fark > 0) partiGiris(k.ilac_id, sayim.sube_id, fark, { kaynak: `sayım #${sayim.id}` });
      else partiCikis(k.ilac_id, sayim.sube_id, -fark);
      db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, ?, ?, ?)').run(
        k.ilac_id,
        sayim.sube_id,
        fark > 0 ? 'giris' : 'cikis',
        Math.abs(fark),
        `Sayım farkı (sayım #${sayim.id})`
      );
    }
    // Stok yalnız eczacı/yönetici onayıyla değişir (rota rolü sınırlar); onaylayan ve zaman kayda geçer.
    db.prepare("UPDATE sayimlar SET durum = 'tamamlandi', bitis = datetime('now'), onaylayan_id = ?, onay_zamani = datetime('now') WHERE id = ?")
      .run(req.user.id, sayim.id);
    db.prepare("UPDATE sayim_bolumleri SET durum = 'bitti', guncelleme = datetime('now') WHERE sayim_id = ? AND durum != 'bitti'").run(sayim.id);
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'Sayım tamamlanamadı' });
  }
  res.json({ ...db.prepare('SELECT * FROM sayimlar WHERE id = ?').get(sayim.id), its_stok_listesi: undefined });
});

router.post('/:id/iptal', (req, res) => {
  const sayim = sayimGetir(req.params.id, req);
  if (!sayim) return res.status(404).json({ error: 'Sayım bulunamadı' });
  if (sayim.durum !== 'acik') return res.status(400).json({ error: 'Sayım zaten kapanmış' });
  db.prepare("UPDATE sayimlar SET durum = 'iptal', bitis = datetime('now') WHERE id = ?").run(sayim.id);
  res.json({ ...db.prepare('SELECT * FROM sayimlar WHERE id = ?').get(sayim.id), its_stok_listesi: undefined });
});

module.exports = router;
// Karekodla raf sayımı (rafSayim.js) aynı kapsam, erişim ve hareket sınırı kurallarını kullanır.
module.exports.yardimcilar = { sayimGetir, kapsamSorgusu, sonHareket, sonrakiNet, sktIncelemesiGerekli };
