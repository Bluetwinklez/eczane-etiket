const { iptalsizSatis } = require('../satisIptali');
const { yerelGun, sqlYerelGun, yerelDamga } = require('../zaman');
const express = require('express');
const { randomBytes } = require('node:crypto');
const { belirtecOzeti } = require('./sogukSensor');
const { db } = require('../db');
const { requireRole } = require('../auth');
const { partiCikis } = require('../partiler');
const { sendPdf } = require('../export');
const GC = require('../geriCagirma');

const { servisYaniti, yanitla } = require('../servis');
const router = express.Router();
const yonetici = requireRole('admin', 'eczaci');

// Soguk zincir icin kabul edilen aralik (°C)
const SICAKLIK_MIN = 2;
const SICAKLIK_MAX = 8;

// Belirli bir partiden stok dusurur, stok hareketi yazar
function partidenDus(ilacId, subeId, partiId, adet, aciklama) {
  const dagilim = partiCikis(ilacId, subeId, adet, partiId);
  const dusulen = dagilim.reduce((t, d) => t + d.adet, 0);
  if (dusulen > 0) {
    db.prepare('UPDATE ilac_stok SET stok = stok - ? WHERE ilac_id = ? AND sube_id = ?').run(dusulen, ilacId, subeId);
    db.prepare("INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, 'cikis', ?, ?)").run(
      ilacId,
      subeId,
      dusulen,
      aciklama
    );
  }
  return dusulen;
}

// ---- Geri cagirma: parti numarasiyla kime satildigini ve stoktaki miktari bulur ----
// Stok: yonetici butun subeleri, eczaci kendi subesini gorur. Satislar her zaman kullanicinin subesindendir.
function geriCagirmaSorgu(ilacId, partiNo, user) {
  const subeId = user.sube_id;
  const lot = GC.lotAnahtari(partiNo);
  const partiler = db
    .prepare(
      `SELECT p.id, p.parti_no, p.skt, p.miktar, p.giris_miktari, s.ad AS sube_adi, p.sube_id
       FROM ilac_partileri p JOIN subeler s ON s.id = p.sube_id
       WHERE p.ilac_id = ? AND p.parti_no IS NOT NULL AND (? OR p.sube_id = ?) ORDER BY p.sube_id, p.id`
    )
    .all(ilacId, user.rol === 'admin' ? 1 : 0, subeId)
    .filter((p) => GC.lotAnahtari(p.parti_no) === lot);
  const partidenSatislar = db
    .prepare(
      `SELECT sa.id AS satis_id, sa.tarih, SUM(skp.adet) AS adet, m.id AS musteri_id, m.ad_soyad AS musteri_adi, m.telefon
       FROM satis_kalemi_partileri skp
       JOIN ilac_partileri p ON p.id = skp.parti_id
       JOIN satis_kalemleri sk ON sk.id = skp.satis_kalem_id
       JOIN satislar sa ON sa.id = sk.satis_id
       LEFT JOIN musteriler m ON m.id = sa.musteri_id
       WHERE p.id IN (SELECT value FROM json_each(?)) AND sa.sube_id = ? AND ${iptalsizSatis('sa')}
       GROUP BY sa.id`
    )
    .all(JSON.stringify(partiler.filter((p) => p.sube_id === subeId).map((p) => p.id)), subeId);
  // Okutulan karekod kutunun gercek partisini gosterir. Okutulan kutu artik kendi partisinden duser; eski satislarda ve partisi
  // kayitta bulunmayan kutuda stok kaydi baska partiden dusmustur. Okutulmayan (ve telefondan okutulan) kutu yalniz stok kaydindan bulunur.
  const okutulan = db
    .prepare(
      `SELECT kh.satis_id, kh.parti_no, COUNT(DISTINCT kh.seri_no) AS kutu, sa.tarih, m.id AS musteri_id, m.ad_soyad AS musteri_adi, m.telefon,
         (SELECT SUM(sk.adet) FROM satis_kalemleri sk WHERE sk.satis_id = sa.id AND sk.ilac_id = kh.ilac_id) AS urun_adedi
       FROM karekod_hareketleri kh
       JOIN satislar sa ON sa.id = kh.satis_id
       LEFT JOIN musteriler m ON m.id = sa.musteri_id
       WHERE kh.ilac_id = ? AND kh.tip = 'satis' AND kh.parti_no IS NOT NULL AND kh.sube_id = ? AND sa.sube_id = ? AND ${iptalsizSatis('sa')}
       GROUP BY kh.satis_id, kh.parti_no`
    )
    .all(ilacId, subeId, subeId);
  const satislar = new Map(partidenSatislar.map((s) => [s.satis_id, { ...s, okutuldu: false }]));
  const okunan = new Map();
  for (const { satis_id, tarih, musteri_id, musteri_adi, telefon, ...o } of okutulan) {
    const s = okunan.get(satis_id) || { satis: { satis_id, tarih, musteri_id, musteri_adi, telefon }, urun_adedi: o.urun_adedi || 0, bu: 0, baska: 0 };
    s[GC.lotAnahtari(o.parti_no) === lot ? 'bu' : 'baska'] += o.kutu;
    okunan.set(satis_id, s);
  }
  // Baska partiden okutulan kutular stok kaydina gore bu partiden gorunse de sayilmaz; hepsi oyleyse satis etkilenmez
  for (const [id, o] of okunan) {
    const adet = Math.max(o.bu, Math.min(satislar.get(id)?.adet || 0, o.urun_adedi - o.baska));
    if (adet > 0) satislar.set(id, { ...o.satis, adet, okutuldu: o.bu > 0 });
    else satislar.delete(id);
  }
  return { partiler, satislar: [...satislar.values()].sort((a, b) => b.tarih.localeCompare(a.tarih) || b.satis_id - a.satis_id) };
}

const GERI_CAGIRMA_SQL = `SELECT g.*, i.ad AS ilac_adi, k.ad_soyad AS kullanici_adi, kp.ad_soyad AS kapatan FROM geri_cagirmalar g
  JOIN ilaclar i ON i.id = g.ilac_id LEFT JOIN kullanicilar k ON k.id = g.kullanici_id LEFT JOIN kullanicilar kp ON kp.id = g.kapatan_id`;
const geriCagirmaKaydi = (id, subeId) => db.prepare(`${GERI_CAGIRMA_SQL} WHERE g.id = ? AND g.sube_id = ?`).get(id, subeId);

router.get('/geri-cagirma/sorgu', yonetici, (req, res) => {
  const ilacId = Number(req.query.ilac_id);
  const partiNo = String(req.query.parti_no || '').trim();
  if (!ilacId || !partiNo) return res.status(400).json({ error: 'İlaç ve parti numarası zorunludur' });
  res.json({ ...geriCagirmaSorgu(ilacId, partiNo, req.user), acik: GC.acikLotlar(req.user.sube_id, ilacId).has(GC.lotAnahtari(partiNo)) });
});

router.get('/geri-cagirmalar', yonetici, (req, res) => {
  // Acik kayit eski de olsa listede kalir: kapatilabildigi tek ekran burasi
  const kayitlar = db.prepare(`${GERI_CAGIRMA_SQL} WHERE g.sube_id = ? ORDER BY g.durum <> 'acik', g.tarih DESC, g.id DESC LIMIT 200`).all(req.user.sube_id);
  const bekleyen = new Set(GC.gozdenGecirilecekler(req.user.sube_id).map((g) => g.id));
  res.json(kayitlar.map((g) => ({ ...g, gozden_gecirilecek: bekleyen.has(g.id) })));
});

// Guncellemeden onceki acik kayitlarin bildirimi: eczaci gordum deyince bir daha gosterilmez, kayitlar acik kalir
router.post('/geri-cagirmalar/gozden-gecir', yonetici, (req, res) => {
  const { changes } = db.prepare("UPDATE geri_cagirmalar SET gozden_gecirildi = 1 WHERE sube_id = ? AND durum = 'acik' AND gozden_gecirildi = 0").run(req.user.sube_id);
  res.json({ isaretlenen: changes });
});

router.post('/geri-cagirmalar', yonetici, (req, res) => {
  const ilacId = Number(req.body.ilac_id);
  const partiNo = String(req.body.parti_no || '').trim();
  const ilac = db.prepare('SELECT id, ad FROM ilaclar WHERE id = ?').get(ilacId);
  if (!ilac || !partiNo) return res.status(400).json({ error: 'İlaç ve parti numarası zorunludur' });
  const aciklama = req.body.aciklama;
  if (aciklama != null && (typeof aciklama !== 'string' || aciklama.length > 500)) {
    return res.status(400).json({ error: 'Açıklama en fazla 500 karakterlik yazı olmalı' });
  }
  if (partiNo.length > 100) return res.status(400).json({ error: 'Parti numarası en fazla 100 karakter olabilir' });
  const { partiler, satislar } = geriCagirmaSorgu(ilacId, partiNo, req.user);
  // Hic gelmemis parti de geri cagrilabilir (depodan sonra gelirse uyarilir); yazim hatasi olmasin diye ayrica onay istenir
  if (!partiler.length && !satislar.length && req.body.kayitsiz_onay !== true) {
    return res.status(404).json({ error: 'Bu parti numarası kayıtlı değil', kod: 'parti_kayitsiz' });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const info = db
      .prepare('INSERT INTO geri_cagirmalar (sube_id, ilac_id, parti_no, aciklama, etkilenen_satis, kullanici_id, gozden_gecirildi) VALUES (?, ?, ?, ?, ?, ?, 1)')
      .run(req.user.sube_id, ilacId, partiNo, aciklama?.trim() || null, satislar.length, req.user.id);
    const id = Number(info.lastInsertRowid);
    let cekilen = 0;
    if (req.body.stoktan_cek) {
      for (const p of partiler.filter((x) => x.sube_id === req.user.sube_id && x.miktar > 0)) {
        cekilen += partidenDus(ilacId, req.user.sube_id, p.id, p.miktar, `Geri çağırma #${id} (parti ${partiNo})`);
      }
      db.prepare('UPDATE geri_cagirmalar SET stoktan_cekilen = ? WHERE id = ?').run(cekilen, id);
    }
    db.exec('COMMIT');
    res.status(201).json({ ...geriCagirmaKaydi(id, req.user.sube_id), ...geriCagirmaSorgu(ilacId, partiNo, req.user) });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Geri çağırma kaydedilemedi' });
  }
});

// Geri cagirmayi kapatir (is bitti) ya da iptal eder (yanlis kayit): parti yeniden satilabilir
router.post('/geri-cagirmalar/:id/kapat', yonetici, (req, res) => {
  const { durum, neden } = req.body || {};
  if (!['kapandi', 'iptal'].includes(durum)) return res.status(400).json({ error: 'Kapatma ya da iptal seçin' });
  if (typeof neden !== 'string' || neden.trim().length < 3 || neden.length > 300) return res.status(400).json({ error: 'Nedeni yazın (3-300 karakter)' });
  db.exec('BEGIN IMMEDIATE');
  let bitti = false;
  try {
    const kayit = geriCagirmaKaydi(req.params.id, req.user.sube_id);
    if (!kayit) return res.status(404).json({ error: 'Geri çağırma bulunamadı' });
    if (kayit.durum !== 'acik') return res.status(409).json({ error: 'Bu geri çağırma zaten kapatılmış' });
    db.prepare("UPDATE geri_cagirmalar SET durum = ?, kapanis_nedeni = ?, kapatan_id = ?, kapanis_tarihi = datetime('now') WHERE id = ?")
      .run(durum, neden.trim(), req.user.id, kayit.id);
    db.exec('COMMIT');
    bitti = true;
    // Ayni parti icin acik baska kayit varsa parti hala satilamaz
    const halaAcik = GC.acikLotlar(req.user.sube_id, kayit.ilac_id).has(GC.lotAnahtari(kayit.parti_no));
    res.json({ ...geriCagirmaKaydi(kayit.id, req.user.sube_id), hala_acik: halaAcik });
  } finally {
    if (!bitti) db.exec('ROLLBACK');
  }
});

// ---- Imha tutanagi ----
router.get('/imha-adaylari', yonetici, (req, res) => {
  const bugun = yerelGun();
  const sinirli = req.query.limit !== undefined;
  const offset = Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number.parseInt(req.query.offset, 10) || 0));
  const cagrilan = JSON.stringify(GC.cagrilanPartiKimlikleri(req.user.sube_id));
  res.json(
    db
      .prepare(
        `SELECT p.id AS parti_id, p.ilac_id, i.ad AS ilac_adi, p.parti_no, p.skt, p.miktar, i.alis_fiyati,
                CASE WHEN p.skt < ? THEN 1 ELSE 0 END AS skt_gecmis,
                p.id IN (SELECT value FROM json_each(?)) AS geri_cagirma
         FROM ilac_partileri p JOIN ilaclar i ON i.id = p.ilac_id
         WHERE p.sube_id = ? AND p.miktar > 0 AND ((p.skt IS NOT NULL AND p.skt < date(?, '+30 days')) OR p.id IN (SELECT value FROM json_each(?)))
         ORDER BY geri_cagirma DESC, p.skt, i.ad, p.id${sinirli ? ' LIMIT 100 OFFSET ?' : ''}`
      )
      .all(bugun, cagrilan, req.user.sube_id, bugun, cagrilan, ...(sinirli ? [offset] : []))
  );
});

router.get('/imhalar', yonetici, (req, res) => {
  res.json(
    db
      .prepare(
        `SELECT im.*, k.ad_soyad AS kullanici_adi, (SELECT ad_soyad FROM kullanicilar WHERE id = im.geri_alan_kullanici_id) AS geri_alan_adi, (SELECT COUNT(*) FROM imha_kalemleri WHERE imha_id = im.id) AS kalem_sayisi
         FROM imhalar im LEFT JOIN kullanicilar k ON k.id = im.kullanici_id
         WHERE im.sube_id = ? ORDER BY im.tarih DESC, im.id DESC LIMIT 200`
      )
      .all(req.user.sube_id)
  );
});

const imhaGeriAlma = require('../stokCikisiGeriAl').rotalar('imha');
router.get('/imhalar/:id/geri-al', yonetici, imhaGeriAlma.onizle);
router.post('/imhalar/:id/geri-al', yonetici, imhaGeriAlma.uygula);

const IMHA_YONTEMLERI = ['lisansli_firma', 'depo_iadesi', 'diger'];
router.post('/imhalar', yonetici, (req, res) => {
  const kalemler = Array.isArray(req.body.kalemler) ? req.body.kalemler : [];
  if (!kalemler.length) return res.status(400).json({ error: 'En az bir kalem seçin' });
  if (!IMHA_YONTEMLERI.includes(req.body.yontem)) return res.status(400).json({ error: 'Geçersiz imha yöntemi' });
  for (const [alan, sinir] of [['tanik', 120], ['aciklama', 500]]) {
    const v = req.body[alan];
    if (v != null && (typeof v !== 'string' || v.length > sinir)) return res.status(400).json({ error: 'Tanık ya da açıklama geçersiz' });
  }

  const partiGetir = db.prepare(
    `SELECT p.*, i.ad AS ilac_adi, i.alis_fiyati FROM ilac_partileri p JOIN ilaclar i ON i.id = p.ilac_id WHERE p.id = ? AND p.sube_id = ?`
  );
  const hazir = [];
  for (const k of kalemler) {
    if (!k || typeof k !== 'object') return res.status(400).json({ error: 'Geçersiz kalem' });
    const parti = partiGetir.get(Number(k.parti_id), req.user.sube_id);
    const adet = Number(k.adet);
    if (!parti) return res.status(404).json({ error: 'Parti bulunamadı' });
    // Ayni parti iki satirda yazilirsa imha tutanagi eldekinden fazla adet gosterir
    if (hazir.some((h) => h.parti.id === parti.id)) return res.status(400).json({ error: `${parti.ilac_adi}: aynı parti iki kez yazılamaz` });
    if (!(Number.isInteger(adet) && adet > 0 && adet <= parti.miktar)) {
      return res.status(400).json({ error: `${parti.ilac_adi}: adet 1 ile ${parti.miktar} arasında olmalı` });
    }
    hazir.push({ parti, adet });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const info = db
      .prepare('INSERT INTO imhalar (sube_id, yontem, tanik, aciklama, kullanici_id) VALUES (?, ?, ?, ?, ?)')
      .run(req.user.sube_id, req.body.yontem, req.body.tanik || null, req.body.aciklama || null, req.user.id);
    const id = Number(info.lastInsertRowid);
    const kalemEkle = db.prepare(
      'INSERT INTO imha_kalemleri (imha_id, ilac_id, ilac_adi, parti_id, parti_no, skt, adet, birim_maliyet) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    );
    let toplamAdet = 0;
    let toplamMaliyet = 0;
    for (const { parti, adet } of hazir) {
      partidenDus(parti.ilac_id, req.user.sube_id, parti.id, adet, `İmha #${id}`);
      kalemEkle.run(id, parti.ilac_id, parti.ilac_adi, parti.id, parti.parti_no, parti.skt, adet, parti.alis_fiyati || 0);
      toplamAdet += adet;
      toplamMaliyet += adet * (parti.alis_fiyati || 0);
    }
    db.prepare('UPDATE imhalar SET toplam_adet = ?, toplam_maliyet = ? WHERE id = ?').run(toplamAdet, Math.round(toplamMaliyet * 100) / 100, id);
    db.exec('COMMIT');
    res.status(201).json(db.prepare('SELECT * FROM imhalar WHERE id = ?').get(id));
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'İmha kaydedilemedi' });
  }
});

const YONTEM_ADI = { lisansli_firma: 'Lisanslı imha firması', depo_iadesi: 'Depoya iade', diger: 'Diğer' };
router.get('/imhalar/:id/tutanak', yonetici, (req, res) => {
  const imha = db.prepare('SELECT * FROM imhalar WHERE id = ? AND sube_id = ?').get(req.params.id, req.user.sube_id);
  if (!imha) return res.status(404).json({ error: 'İmha kaydı bulunamadı' });
  const kalemler = db.prepare('SELECT * FROM imha_kalemleri WHERE imha_id = ? ORDER BY id').all(imha.id);
  const baslik = `İmha Tutanağı #${imha.id} — ${yerelDamga(imha.tarih).slice(0, 10)} — ${YONTEM_ADI[imha.yontem]}${imha.tanik ? ' — Tanık: ' + imha.tanik : ''}${imha.geri_alma_tarihi ? ' — GERİ ALINDI' : ''}`;
  if (req.query.format === 'pdf') {
    return sendPdf(res, `imha-tutanagi-${imha.id}.pdf`, baslik, kalemler, [
      { alan: 'ilac_adi', baslik: 'Ürün' },
      { alan: 'parti_no', baslik: 'Parti No' },
      { alan: 'skt', baslik: 'SKT' },
      { alan: 'adet', baslik: 'Adet' },
      { alan: 'birim_maliyet', baslik: 'Birim Maliyet (TL)' }
    ]);
  }
  res.json({ ...imha, yontem_adi: YONTEM_ADI[imha.yontem], kalemler });
});

// ---- Soguk zincir sicaklik defteri ----
router.get('/sensorler', yonetici, (req, res) => {
  res.json(db.prepare(`SELECT id, ad, alt_esik, ust_esik, iptal_zamani FROM sicaklik_sensorleri
    WHERE sube_id = ? ORDER BY iptal_zamani IS NOT NULL, id DESC`).all(req.user.sube_id));
});

router.post('/sensorler', yonetici, (req, res) => {
  const ad = typeof req.body.ad === 'string' ? req.body.ad.trim() : '';
  const { alt_esik = SICAKLIK_MIN, ust_esik = SICAKLIK_MAX } = req.body;
  if (!ad || ad.length > 40 || !Number.isFinite(alt_esik) || !Number.isFinite(ust_esik) ||
      alt_esik < -30 || ust_esik > 50 || alt_esik >= ust_esik) {
    return res.status(400).json({ error: 'Cihaz adını ve sıcaklık eşiklerini kontrol edin.' });
  }
  const belirtec = randomBytes(32).toString('base64url');
  const { lastInsertRowid } = db.prepare(`INSERT INTO sicaklik_sensorleri (sube_id, ad, belirtec_ozeti, alt_esik, ust_esik)
    VALUES (?, ?, ?, ?, ?)`).run(req.user.sube_id, ad, belirtecOzeti(belirtec), alt_esik, ust_esik);
  res.set('Cache-Control', 'no-store').status(201).json({ id: Number(lastInsertRowid), belirtec });
});

router.delete('/sensorler/:id', yonetici, (req, res) => {
  const { changes } = db.prepare(`UPDATE sicaklik_sensorleri SET belirtec_ozeti = NULL,
    iptal_zamani = COALESCE(iptal_zamani, datetime('now')) WHERE id = ? AND sube_id = ?`).run(req.params.id, req.user.sube_id);
  if (!changes) return res.status(404).json({ error: 'Cihaz bulunamadı.' });
  res.status(204).end();
});

const OLCUM_SQL = `FROM sicaklik_kayitlari s WHERE s.sube_id = ? AND s.tarih >= datetime('now', ?)`;

function csvAlan(deger) {
  let metin = String(deger ?? '');
  if (typeof deger === 'string' && /^[\s]*[=+@-]/.test(deger)) metin = "'" + metin;
  return '"' + metin.replaceAll('"', '""') + '"';
}

router.get('/sicaklik', (req, res) => {
  const gun = Math.min(Math.max(Math.floor(Number(req.query.gun)) || 7, 1), 90);
  const alanlar = [req.user.sube_id, `-${gun} days`];
  if (req.query.format === 'csv') {
    const baslik = ['Zaman (UTC)', 'Dolap / cihaz', 'Sıcaklık (°C)', 'Nem (%)', 'Aralık dışı', 'Kaynak'];
    const satirlar = db.prepare(`SELECT tarih, dolap, sicaklik, nem, aralik_disi, sensor_id ${OLCUM_SQL}
      ORDER BY tarih DESC, id DESC`).all(...alanlar);
    const csv = [baslik, ...satirlar.map((k) => [
      k.tarih.replace(' ', 'T') + 'Z', k.dolap, k.sicaklik, k.nem, k.aralik_disi, k.sensor_id ? 'Sensör' : 'Elle'
    ])].map((s) => s.map(csvAlan).join(';')).join('\r\n');
    return res.type('text/csv; charset=utf-8').attachment('sicaklik-kayitlari.csv').send('\ufeff' + csv);
  }
  const limit = Math.min(Math.max(Math.floor(Number(req.query.limit)) || -1, -1), 1000);
  const kayitlar = db.prepare(`
    SELECT s.*, k.ad_soyad AS kullanici_adi FROM sicaklik_kayitlari s LEFT JOIN kullanicilar k ON k.id = s.kullanici_id
    WHERE s.sube_id = ? AND s.tarih >= datetime('now', ?) ORDER BY s.tarih DESC, s.id DESC LIMIT ?
  `).all(...alanlar, limit);
  const ozet = db.prepare(`SELECT COUNT(*) AS olcum, COALESCE(SUM(aralik_disi), 0) AS aralik_disi,
    MIN(sicaklik) AS en_dusuk, MAX(sicaklik) AS en_yuksek,
    COUNT(CASE WHEN ${sqlYerelGun('tarih')} = ? THEN 1 END) AS bugun_olcum ${OLCUM_SQL}`).get(yerelGun(), ...alanlar);
  const gunler = db.prepare(`SELECT ${sqlYerelGun('tarih')} AS gun, MIN(sicaklik) AS min, MAX(sicaklik) AS max
    ${OLCUM_SQL} GROUP BY gun ORDER BY gun`).all(...alanlar);
  res.json({ aralik: { min: SICAKLIK_MIN, max: SICAKLIK_MAX }, kayitlar, ozet, gunler });
});

function sicaklikEkle(user, govde) {
  const ham = govde.sicaklik;
  const sicaklik = typeof ham === 'number' || (typeof ham === 'string' && ham.trim() !== '') ? Number(ham) : NaN;
  if (!Number.isFinite(sicaklik) || sicaklik < -30 || sicaklik > 50) {
    return servisYaniti(400, { error: 'Sıcaklık -30 ile 50 °C arasında bir sayı olmalı' });
  }
  const metinMi = (v, sinir) => v == null || (typeof v === 'string' && v.length <= sinir);
  if (!metinMi(govde.dolap, 40) || !metinMi(govde.notlar, 300)) return servisYaniti(400, { error: 'Dolap adı ya da not geçersiz' });
  const dolap = String(govde.dolap || 'Buzdolabı').trim().slice(0, 40) || 'Buzdolabı';
  const araliktaDegil = sicaklik < SICAKLIK_MIN || sicaklik > SICAKLIK_MAX ? 1 : 0;
  const info = db
    .prepare('INSERT INTO sicaklik_kayitlari (sube_id, dolap, sicaklik, aralik_disi, notlar, kullanici_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(user.sube_id, dolap, sicaklik, araliktaDegil, govde.notlar || null, user.id);
  return servisYaniti(201, db.prepare('SELECT * FROM sicaklik_kayitlari WHERE id = ?').get(info.lastInsertRowid));
}
router.post('/sicaklik', (req, res) => yanitla(res, sicaklikEkle(req.user, req.body)));

module.exports = router;
module.exports.servis = { sicaklikEkle };
module.exports.SICAKLIK_ARALIGI = { min: SICAKLIK_MIN, max: SICAKLIK_MAX };
