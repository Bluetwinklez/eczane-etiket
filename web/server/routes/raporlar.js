const express = require('express');
const { db } = require('../db');
const { sendCsv, sendPdf } = require('../export');
const { URUN_TIPLERI, RECETE_TURLERI, KONTROLLU_TURLER } = require('../sabitler');
const { sqlSaatFarki, yerelGun, sqlYerelGun } = require('../zaman');

const router = express.Router();

// Kalemin gercek (tahsil edilen) cirosu: satis_kalemleri.ara_toplam kampanya sonrasi tutardir; satis geneline
// uygulanan yuzde indirim ve puanla odenen kisim kaleme yazilmaz. Kar raporlari bunu saymazsa indirimli satis
// karli, zararina satis karli gorunur. Oran iade hesabiyla aynidir (routes/iadeler.js genelIndirimCarpani).
const INDIRIM_CARPANI = `(CASE WHEN sa.ara_toplam - COALESCE(sa.kampanya_indirimi, 0) > 0
  THEN 1.0 - (COALESCE(sa.indirim_tutari, 0) + COALESCE(sa.puan_indirimi, 0)) / (sa.ara_toplam - COALESCE(sa.kampanya_indirimi, 0)) ELSE 1 END)`;
const netCiro = (k = 'sk') => `(${k}.ara_toplam * ${INDIRIM_CARPANI})`;

function resolveSubeId(req, queryValue) {
  if (req.user.rol === 'admin' && queryValue) {
    return queryValue === 'all' ? null : Number(queryValue);
  }
  return req.user.sube_id;
}

function tarihFiltresi(baslangic, bitis) {
  const kosullar = [];
  const params = [];
  if (baslangic) {
    kosullar.push(`${sqlYerelGun('sa.tarih')} >= ?`);
    params.push(baslangic);
  }
  if (bitis) {
    kosullar.push(`${sqlYerelGun('sa.tarih')} <= ?`);
    params.push(bitis);
  }
  return { kosul: kosullar.length ? ' AND ' + kosullar.join(' AND ') : '', params };
}

function cikisYap(req, res, filename, title, rows, columns) {
  const format = req.query.format || 'json';
  if (format === 'csv') return sendCsv(res, filename + '.csv', rows, columns);
  if (format === 'pdf') return sendPdf(res, filename + '.pdf', title, rows, columns);
  return res.json(rows);
}

// 11. Gun/hafta/ay satis raporu
router.get('/satis', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const periyot = req.query.periyot || 'gunluk';
  const grup = periyot === 'aylik' ? '%Y-%m' : periyot === 'haftalik' ? '%Y-W%W' : '%Y-%m-%d';
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);

  let sql = `
    SELECT strftime('${grup}', sa.tarih, '${sqlSaatFarki()}') AS donem, COUNT(*) AS satis_adedi, SUM(sa.toplam_tutar) AS toplam_ciro
    FROM satislar sa
    WHERE 1=1 ${kosul}
  `;
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  sql += ' GROUP BY donem ORDER BY donem DESC';

  const rows = db.prepare(sql).all(...params);
  cikisYap(req, res, 'satis-raporu', 'Satış Raporu', rows, [
    { alan: 'donem', baslik: 'Dönem' },
    { alan: 'satis_adedi', baslik: 'Satış Adedi' },
    { alan: 'toplam_ciro', baslik: 'Toplam Ciro (TL)' }
  ]);
});

// 12. En cok satan ilaclar
router.get('/en-cok-satan', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const limit = Math.min(500, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);

  let sql = `
    SELECT sk.ilac_adi, SUM(sk.adet) AS toplam_adet, ROUND(SUM(${netCiro()}), 2) AS toplam_ciro
    FROM satis_kalemleri sk
    JOIN satislar sa ON sa.id = sk.satis_id
    WHERE 1=1 ${kosul}
  `;
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  sql += ' GROUP BY sk.ilac_adi ORDER BY toplam_adet DESC LIMIT ?';
  params.push(limit);

  const rows = db.prepare(sql).all(...params);
  cikisYap(req, res, 'en-cok-satan', 'En Çok Satan İlaçlar', rows, [
    { alan: 'ilac_adi', baslik: 'İlaç' },
    { alan: 'toplam_adet', baslik: 'Satılan Adet' },
    { alan: 'toplam_ciro', baslik: 'Toplam Ciro (TL)' }
  ]);
});

// 13. Kritik stok + SKT raporu
router.get('/kritik-stok-skt', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  // skt: elde stogu kalan partiler arasindaki en yakin son kullanma tarihi
  const sql = subeId
    ? `SELECT i.id, i.ad, i.kritik_stok, COALESCE(s.stok, 0) AS stok,
              (SELECT MIN(p.skt) FROM ilac_partileri p WHERE p.ilac_id = i.id AND p.sube_id = ? AND p.miktar > 0) AS skt
       FROM ilaclar i
       LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ? ORDER BY i.ad`
    : `SELECT i.id, i.ad, i.kritik_stok, COALESCE(SUM(s.stok), 0) AS stok,
              (SELECT MIN(p.skt) FROM ilac_partileri p WHERE p.ilac_id = i.id AND p.miktar > 0) AS skt
       FROM ilaclar i
       LEFT JOIN ilac_stok s ON s.ilac_id = i.id GROUP BY i.id ORDER BY i.ad`;
  const rows = subeId ? db.prepare(sql).all(subeId, subeId) : db.prepare(sql).all();

  const otuzGunSonra = yerelGun(30);
  const filtreli = rows.filter((r) => r.stok <= r.kritik_stok || (r.skt && r.skt <= otuzGunSonra));

  cikisYap(req, res, 'kritik-stok-skt-raporu', 'Kritik Stok ve SKT Raporu', filtreli, [
    { alan: 'ad', baslik: 'İlaç' },
    { alan: 'stok', baslik: 'Stok' },
    { alan: 'kritik_stok', baslik: 'Kritik Stok Sınırı' },
    { alan: 'skt', baslik: 'Son Kullanma Tarihi' }
  ]);
});

// 14. Kar-zarar raporu (isletme giderleri dahil net kar)
router.get('/kar-zarar', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);

  let sql = `
    SELECT strftime('%Y-%m-%d', sa.tarih, '${sqlSaatFarki()}') AS tarih,
           SUM(${netCiro()}) AS toplam_satis,
           SUM(sk.alis_fiyati * sk.adet) AS toplam_maliyet,
           SUM(${netCiro()} - sk.alis_fiyati * sk.adet) AS kar
    FROM satis_kalemleri sk
    JOIN satislar sa ON sa.id = sk.satis_id
    WHERE 1=1 ${kosul}
  `;
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  sql += ' GROUP BY tarih';

  const satisSatirlari = db.prepare(sql).all(...params);

  const giderKosullar = [];
  const giderParams = [];
  if (req.query.baslangic) {
    giderKosullar.push('tarih >= ?');
    giderParams.push(req.query.baslangic);
  }
  if (req.query.bitis) {
    giderKosullar.push('tarih <= ?');
    giderParams.push(req.query.bitis);
  }
  if (subeId) {
    giderKosullar.push('sube_id = ?');
    giderParams.push(subeId);
  }
  const giderWhere = giderKosullar.length ? ' WHERE ' + giderKosullar.join(' AND ') : '';
  const giderSatirlari = db
    .prepare(`SELECT tarih, SUM(tutar) AS toplam_gider FROM giderler${giderWhere} GROUP BY tarih`)
    .all(...giderParams);

  // Iadeler: iade tutari ciroyu azaltir; stoga geri alinan urunun maliyeti geri kazanilir,
  // stoga alinamayan (hasarli/acilmis) urunun maliyeti zarar olarak kalir.
  const iadeKosul = kosul.replace(/sa\.tarih/g, 'i.tarih');
  let iadeSql = `
    SELECT strftime('%Y-%m-%d', i.tarih, '${sqlSaatFarki()}') AS tarih,
           SUM(ik.tutar) AS toplam_iade,
           SUM(CASE WHEN i.stoga_alindi = 1 THEN ik.alis_fiyati * ik.adet ELSE 0 END) AS geri_alinan_maliyet
    FROM iade_kalemleri ik
    JOIN iadeler i ON i.id = ik.iade_id
    WHERE 1=1 ${iadeKosul}`;
  const iadeParams = params.slice(0, params.length - (subeId ? 1 : 0));
  if (subeId) {
    iadeSql += ' AND i.sube_id = ?';
    iadeParams.push(subeId);
  }
  iadeSql += ' GROUP BY tarih';
  const iadeSatirlari = db.prepare(iadeSql).all(...iadeParams);

  const bosGun = (tarih) => ({ tarih, toplam_satis: 0, toplam_iade: 0, toplam_maliyet: 0, kar: 0, toplam_gider: 0 });
  const gunMap = new Map();
  for (const r of satisSatirlari) {
    gunMap.set(r.tarih, { ...bosGun(r.tarih), toplam_satis: r.toplam_satis, toplam_maliyet: r.toplam_maliyet, kar: r.kar });
  }
  for (const i of iadeSatirlari) {
    const mevcut = gunMap.get(i.tarih) || bosGun(i.tarih);
    mevcut.toplam_iade = i.toplam_iade;
    mevcut.toplam_maliyet -= i.geri_alinan_maliyet;
    mevcut.kar -= i.toplam_iade - i.geri_alinan_maliyet;
    gunMap.set(i.tarih, mevcut);
  }
  for (const g of giderSatirlari) {
    const mevcut = gunMap.get(g.tarih) || bosGun(g.tarih);
    mevcut.toplam_gider = g.toplam_gider;
    gunMap.set(g.tarih, mevcut);
  }

  const rows = Array.from(gunMap.values())
    .map((r) => ({ ...r, net_kar: r.kar - r.toplam_gider }))
    .sort((a, b) => (a.tarih < b.tarih ? 1 : -1));

  cikisYap(req, res, 'kar-zarar-raporu', 'Kâr-Zarar Raporu', rows, [
    { alan: 'tarih', baslik: 'Tarih' },
    { alan: 'toplam_satis', baslik: 'Toplam Satış (TL)' },
    { alan: 'toplam_iade', baslik: 'İade (TL)' },
    { alan: 'toplam_maliyet', baslik: 'Mal Maliyeti (TL)' },
    { alan: 'kar', baslik: 'Brüt Kâr (TL)' },
    { alan: 'toplam_gider', baslik: 'İşletme Gideri (TL)' },
    { alan: 'net_kar', baslik: 'Net Kâr (TL)' }
  ]);
});

// 15. Recete/SGK islem raporu
router.get('/recete-sgk', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);

  let sql = `
    SELECT sa.id, sa.tarih, sa.toplam_tutar, sa.odeme_tipi, m.ad_soyad AS musteri_adi,
           sa.recete_no, sa.recete_turu, sa.doktor_adi
    FROM satislar sa
    LEFT JOIN musteriler m ON m.id = sa.musteri_id
    WHERE (sa.sgk_recete = 1 OR sa.recete_no IS NOT NULL) ${kosul}
  `;
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  sql += ' ORDER BY sa.tarih DESC';

  const rows = db.prepare(sql).all(...params);
  cikisYap(req, res, 'recete-sgk-raporu', 'Reçete/SGK İşlem Raporu', rows, [
    { alan: 'id', baslik: 'Satış No' },
    { alan: 'tarih', baslik: 'Tarih' },
    { alan: 'musteri_adi', baslik: 'Müşteri' },
    { alan: 'recete_no', baslik: 'Reçete No' },
    { alan: 'recete_turu', baslik: 'Reçete Türü' },
    { alan: 'doktor_adi', baslik: 'Doktor' },
    { alan: 'toplam_tutar', baslik: 'Tutar (TL)' }
  ]);
});

// Kontrollu ilac defteri: kirmizi/yesil receteli ilaclarin tum stok giris-cikislari,
// satislarda recete no, doktor ve hasta bilgisi, ilac bazinda yuruyen bakiye
router.get('/kontrollu-ilac', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id) || req.user.sube_id;
  const yer = KONTROLLU_TURLER.map(() => '?').join(',');
  let sql = `
    SELECT h.id, h.tarih, h.ilac_id, i.ad AS ilac_adi, i.recete_turu AS ilac_recete, h.tip, h.adet, h.aciklama,
           CAST(substr(h.aciklama, 8) AS INTEGER) AS satis_no
    FROM stok_hareketleri h JOIN ilaclar i ON i.id = h.ilac_id
    WHERE h.sube_id = ? AND i.recete_turu IN (${yer})`;
  const params = [subeId, ...KONTROLLU_TURLER];
  if (req.query.baslangic) {
    sql += ` AND ${sqlYerelGun('h.tarih')} >= ?`;
    params.push(req.query.baslangic);
  }
  if (req.query.bitis) {
    sql += ` AND ${sqlYerelGun('h.tarih')} <= ?`;
    params.push(req.query.bitis);
  }
  sql += ' ORDER BY i.ad, h.tarih, h.id';
  const hareketler = db.prepare(sql).all(...params);

  const satisBilgisi = db.prepare(
    `SELECT sa.recete_no, sa.recete_turu, sa.doktor_adi, sa.hasta_tc, m.ad_soyad AS hasta
     FROM satislar sa LEFT JOIN musteriler m ON m.id = sa.musteri_id WHERE sa.id = ?`
  );
  // Donem oncesi bakiye: mevcut stoktan donem icindeki net hareket cikarilir
  const mevcut = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?');
  const netDonem = {};
  for (const h of hareketler) netDonem[h.ilac_id] = (netDonem[h.ilac_id] || 0) + (h.tip === 'giris' ? h.adet : -h.adet);
  const bakiye = {};

  const rows = hareketler.map((h) => {
    if (bakiye[h.ilac_id] === undefined) {
      bakiye[h.ilac_id] = ((mevcut.get(h.ilac_id, subeId) || { stok: 0 }).stok) - netDonem[h.ilac_id];
    }
    bakiye[h.ilac_id] += h.tip === 'giris' ? h.adet : -h.adet;
    const satis = h.tip === 'cikis' && /^Sat(is|ış) #\d+$/.test(h.aciklama || '') ? satisBilgisi.get(h.satis_no) : null;
    return {
      tarih: h.tarih,
      ilac_adi: h.ilac_adi,
      recete_rengi: RECETE_TURLERI[h.ilac_recete],
      giris: h.tip === 'giris' ? h.adet : '',
      cikis: h.tip === 'cikis' ? h.adet : '',
      bakiye: bakiye[h.ilac_id],
      aciklama: h.aciklama || '',
      recete_no: satis ? satis.recete_no : '',
      doktor: satis ? satis.doktor_adi : '',
      hasta: satis ? satis.hasta || '' : '',
      hasta_tc: satis ? satis.hasta_tc || '' : ''
    };
  });
  cikisYap(req, res, 'kontrollu-ilac-defteri', 'Kontrollü İlaç Defteri', rows, [
    { alan: 'tarih', baslik: 'Tarih' },
    { alan: 'ilac_adi', baslik: 'İlaç' },
    { alan: 'recete_rengi', baslik: 'Reçete' },
    { alan: 'giris', baslik: 'Giriş' },
    { alan: 'cikis', baslik: 'Çıkış' },
    { alan: 'bakiye', baslik: 'Bakiye' },
    { alan: 'recete_no', baslik: 'Reçete No' },
    { alan: 'doktor', baslik: 'Doktor' },
    { alan: 'hasta', baslik: 'Hasta' },
    { alan: 'hasta_tc', baslik: 'Hasta TC' },
    { alan: 'aciklama', baslik: 'Açıklama' }
  ]);
});

// Recete kayit defteri: donemdeki receteli satislar sira numarasiyla, ilaclariyla birlikte
router.get('/recete-defteri', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id) || req.user.sube_id;
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);
  const satislar = db
    .prepare(
      `SELECT sa.id, sa.tarih, sa.recete_no, sa.recete_turu, sa.recete_tarihi, sa.doktor_adi, sa.hasta_tc,
              sa.toplam_tutar, m.ad_soyad AS hasta
       FROM satislar sa LEFT JOIN musteriler m ON m.id = sa.musteri_id
       WHERE (sa.sgk_recete = 1 OR sa.recete_no IS NOT NULL) ${kosul} AND sa.sube_id = ?
       ORDER BY sa.tarih, sa.id`
    )
    .all(...params, subeId);
  const kalemler = db.prepare('SELECT ilac_adi, adet FROM satis_kalemleri WHERE satis_id = ? ORDER BY id');
  const rows = satislar.map((s, i) => ({
    sira: i + 1,
    tarih: s.tarih,
    recete_no: s.recete_no || '',
    recete_turu: RECETE_TURLERI[s.recete_turu] || s.recete_turu || 'Normal',
    recete_tarihi: s.recete_tarihi || '',
    hasta: s.hasta || '',
    hasta_tc: s.hasta_tc || '',
    doktor: s.doktor_adi || '',
    ilaclar: kalemler.all(s.id).map((k) => `${k.ilac_adi} x${k.adet}`).join(', '),
    tutar: s.toplam_tutar
  }));
  cikisYap(req, res, 'recete-kayit-defteri', 'Reçete Kayıt Defteri', rows, [
    { alan: 'sira', baslik: 'Sıra' },
    { alan: 'tarih', baslik: 'Tarih' },
    { alan: 'recete_no', baslik: 'Reçete No' },
    { alan: 'recete_turu', baslik: 'Tür' },
    { alan: 'recete_tarihi', baslik: 'Reçete Tarihi' },
    { alan: 'hasta', baslik: 'Hasta' },
    { alan: 'hasta_tc', baslik: 'Hasta TC' },
    { alan: 'doktor', baslik: 'Doktor' },
    { alan: 'ilaclar', baslik: 'İlaçlar' },
    { alan: 'tutar', baslik: 'Tutar (TL)' }
  ]);
});

// Doktor bazinda recete: hangi doktorun recetesi kac kez geldi, ciro ve en cok yazilan ilac
router.get('/doktor-bazinda', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id) || req.user.sube_id;
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);
  // Ayni doktor farkli buyuk/kucuk harf ve bosluklarla yazilmis olabilir
  const satislar = db
    .prepare(
      `SELECT sa.id, sa.doktor_adi, sa.toplam_tutar, sa.tarih FROM satislar sa
       WHERE sa.doktor_adi IS NOT NULL AND trim(sa.doktor_adi) <> '' ${kosul} AND sa.sube_id = ?`
    )
    .all(...params, subeId);
  const kalemler = db.prepare('SELECT ilac_adi, adet FROM satis_kalemleri WHERE satis_id = ?');
  const gruplar = new Map();
  for (const s of satislar) {
    const ad = s.doktor_adi.replace(/\s+/g, ' ').trim();
    const anahtar = ad.toLocaleUpperCase('tr-TR');
    const g = gruplar.get(anahtar) || { doktor: ad, recete: 0, ciro: 0, son: '', ilaclar: new Map() };
    g.recete++;
    g.ciro += s.toplam_tutar;
    if (s.tarih > g.son) g.son = s.tarih;
    for (const k of kalemler.all(s.id)) g.ilaclar.set(k.ilac_adi, (g.ilaclar.get(k.ilac_adi) || 0) + k.adet);
    gruplar.set(anahtar, g);
  }
  const rows = [...gruplar.values()]
    .map((g) => {
      const enCok = [...g.ilaclar.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
      return {
        doktor: g.doktor,
        recete_sayisi: g.recete,
        ciro: Math.round(g.ciro * 100) / 100,
        son_recete: g.son,
        en_cok_yazilan: enCok.map(([ad, adet]) => `${ad} (${adet})`).join(', ')
      };
    })
    .sort((a, b) => b.recete_sayisi - a.recete_sayisi || b.ciro - a.ciro);
  cikisYap(req, res, 'doktor-bazinda-recete', 'Doktor Bazında Reçete Raporu', rows, [
    { alan: 'doktor', baslik: 'Doktor' },
    { alan: 'recete_sayisi', baslik: 'Reçete' },
    { alan: 'ciro', baslik: 'Ciro (TL)' },
    { alan: 'son_recete', baslik: 'Son Reçete' },
    { alan: 'en_cok_yazilan', baslik: 'En Çok Yazılan' }
  ]);
});

router.get('/envanter', require('../envanter'));

// 16. Stok degeri raporu (muhasebe/sigorta icin envanter degerlemesi)
router.get('/stok-degeri', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);

  let sql;
  const params = [];
  if (subeId) {
    sql = `
      SELECT COALESCE(i.kategori, 'Diğer') AS kategori,
             COUNT(DISTINCT i.id) AS urun_cesidi,
             SUM(COALESCE(s.stok, 0)) AS toplam_adet,
             SUM(COALESCE(s.stok, 0) * i.alis_fiyati) AS alis_degeri,
             SUM(COALESCE(s.stok, 0) * i.satis_fiyati) AS satis_degeri
      FROM ilaclar i
      LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
      GROUP BY kategori
      ORDER BY alis_degeri DESC
    `;
    params.push(subeId);
  } else {
    sql = `
      SELECT COALESCE(i.kategori, 'Diğer') AS kategori,
             COUNT(DISTINCT i.id) AS urun_cesidi,
             SUM(COALESCE(s.stok, 0)) AS toplam_adet,
             SUM(COALESCE(s.stok, 0) * i.alis_fiyati) AS alis_degeri,
             SUM(COALESCE(s.stok, 0) * i.satis_fiyati) AS satis_degeri
      FROM ilaclar i
      LEFT JOIN ilac_stok s ON s.ilac_id = i.id
      GROUP BY kategori
      ORDER BY alis_degeri DESC
    `;
  }

  const rows = db.prepare(sql).all(...params);
  cikisYap(req, res, 'stok-degeri-raporu', 'Stok Değeri Raporu', rows, [
    { alan: 'kategori', baslik: 'Kategori' },
    { alan: 'urun_cesidi', baslik: 'Ürün Çeşidi' },
    { alan: 'toplam_adet', baslik: 'Toplam Adet' },
    { alan: 'alis_degeri', baslik: 'Alış Değeri (TL)' },
    { alan: 'satis_degeri', baslik: 'Satış Değeri (TL)' }
  ]);
});

// 17. Personel satis performans raporu
function personelPerformansi(subeId, baslangic, bitis) {
  const { kosul, params } = tarihFiltresi(baslangic, bitis);
  let sql = `
    SELECT u.ad_soyad AS personel, u.rol,
           COUNT(sa.id) AS satis_adedi,
           SUM(sa.toplam_tutar) AS toplam_ciro,
           ROUND(AVG(sa.toplam_tutar), 2) AS ortalama_sepet,
           ROUND(SUM((SELECT SUM(${netCiro('k')} - k.alis_fiyati * k.adet) FROM satis_kalemleri k WHERE k.satis_id = sa.id)), 2) AS brut_kar,
           SUM((SELECT COUNT(*) FROM satis_kalemleri k WHERE k.satis_id = sa.id AND k.oneri = 1)) AS oneri_adedi,
           ROUND(COALESCE(SUM((SELECT SUM(${netCiro('k')}) FROM satis_kalemleri k WHERE k.satis_id = sa.id AND k.oneri = 1)), 0), 2) AS oneri_cirosu,
           ROUND(AVG((SELECT COUNT(*) FROM satis_kalemleri k WHERE k.satis_id = sa.id)), 2) AS sepet_kalem
    FROM satislar sa
    JOIN kullanicilar u ON u.id = sa.kullanici_id
    WHERE 1=1 ${kosul}
  `;
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  sql += ' GROUP BY sa.kullanici_id ORDER BY toplam_ciro DESC';

  return db.prepare(sql).all(...params);
}
router.get('/personel-performans', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const rows = personelPerformansi(subeId, req.query.baslangic, req.query.bitis);
  cikisYap(req, res, 'personel-performans-raporu', 'Personel Satış Performans Raporu', rows, [
    { alan: 'personel', baslik: 'Personel' },
    { alan: 'rol', baslik: 'Rol' },
    { alan: 'satis_adedi', baslik: 'Satış Adedi' },
    { alan: 'toplam_ciro', baslik: 'Toplam Ciro (TL)' },
    { alan: 'ortalama_sepet', baslik: 'Ortalama Sepet (TL)' },
    { alan: 'sepet_kalem', baslik: 'Sepet Başına Ürün' },
    { alan: 'brut_kar', baslik: 'Brüt Kâr (TL)' },
    { alan: 'oneri_adedi', baslik: 'Öneriden Satılan Ürün' },
    { alan: 'oneri_cirosu', baslik: 'Öneri Cirosu (TL)' }
  ]);
});

// Urun bazinda kar: ciro, maliyet, kar, marj; zararina satilanlar en ustte
function urunKar(subeId, baslangic, bitis) {
  const { kosul, params } = tarihFiltresi(baslangic, bitis);
  let sql = `
    SELECT sk.ilac_id, MAX(sk.ilac_adi) AS ilac_adi, SUM(sk.adet) AS adet,
           SUM(${netCiro()}) AS ciro, SUM(sk.alis_fiyati * sk.adet) AS maliyet,
           SUM(CASE WHEN ${netCiro()} < sk.alis_fiyati * sk.adet - 0.005 THEN sk.adet ELSE 0 END) AS zararina_adet
    FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id
    WHERE 1=1 ${kosul}`;
  if (subeId) (sql += ' AND sa.sube_id = ?'), params.push(subeId);
  sql += ' GROUP BY sk.ilac_id';
  const satirlar = db.prepare(sql).all(...params);
  // Iadeler: iade tutari ciroyu azaltir; stoga geri alinan urunun maliyeti geri kazanilir (kar-zarar raporuyla ayni kural)
  const iade = tarihFiltresi(baslangic, bitis);
  let iadeSql = `SELECT ik.ilac_id, MAX(ik.ilac_adi) AS ilac_adi, SUM(ik.tutar) AS tutar,
      SUM(CASE WHEN i.stoga_alindi = 1 THEN ik.alis_fiyati * ik.adet ELSE 0 END) AS geri_maliyet
    FROM iade_kalemleri ik JOIN iadeler i ON i.id = ik.iade_id WHERE 1=1 ${iade.kosul.replace(/sa\.tarih/g, 'i.tarih')}`;
  if (subeId) (iadeSql += ' AND i.sube_id = ?'), iade.params.push(subeId);
  const iadeler = new Map(db.prepare(iadeSql + ' GROUP BY ik.ilac_id').all(...iade.params).map((r) => [r.ilac_id, r]));
  // Satis ve iade farkli rapor donemlerine dusebilir; satisi olmayan iadeleri de goster.
  const satisUrunleri = new Set(satirlar.map((r) => r.ilac_id));
  for (const i of iadeler.values()) {
    if (!satisUrunleri.has(i.ilac_id)) {
      satirlar.push({ ilac_id: i.ilac_id, ilac_adi: i.ilac_adi, adet: 0, ciro: 0, maliyet: 0, zararina_adet: 0 });
    }
  }
  const r2 = (n) => Math.round(n * 100) / 100;
  return satirlar
    .map((r) => {
      const i = iadeler.get(r.ilac_id);
      const ciro = r.ciro - (i ? i.tutar : 0);
      const maliyet = r.maliyet - (i ? i.geri_maliyet : 0);
      const kar = r2(ciro - maliyet);
      const marj = ciro > 0.005 ? Math.round((1000 * (ciro - maliyet)) / ciro) / 10 : null;
      return { ...r, ciro: r2(ciro), maliyet: r2(maliyet), kar, marj, iade: r2(i ? i.tutar : 0),
        durum: kar < -0.005 ? 'ZARAR' : r.zararina_adet > 0 ? 'Kısmen zarar' : marj !== null && marj < 10 ? 'Düşük marj' : '' };
    })
    .sort((a, b) => (b.kar < 0) - (a.kar < 0) || b.kar - a.kar)
    .slice(0, 1000);
}
router.get('/urun-kar', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const rows = urunKar(subeId, req.query.baslangic, req.query.bitis);
  cikisYap(req, res, 'urun-kar-raporu', 'Ürün Bazında Kâr Raporu', rows, [
    { alan: 'ilac_adi', baslik: 'Ürün' },
    { alan: 'adet', baslik: 'Adet' },
    { alan: 'ciro', baslik: 'Ciro (TL)' },
    { alan: 'maliyet', baslik: 'Maliyet (TL)' },
    { alan: 'kar', baslik: 'Kâr (TL)' },
    { alan: 'marj', baslik: 'Marj %' },
    { alan: 'durum', baslik: 'Durum' }
  ]);
});

// Depo bazinda kar: her urun en cok alindigi depoya baglanir; o depodan gelen urunlerin satis kari
router.get('/depo-kar', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);
  const anaDepo = new Map(
    db
      .prepare(
        `SELECT mkk.ilac_id, mk.tedarikci_id, t.firma_adi, SUM(mkk.adet + mkk.mf) AS adet, SUM(mkk.alis_fiyati * mkk.adet) AS alim
         FROM mal_kabul_kalemleri mkk JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id JOIN tedarikciler t ON t.id = mk.tedarikci_id
         ${subeId ? 'WHERE mk.sube_id = ?' : ''} GROUP BY mkk.ilac_id, mk.tedarikci_id ORDER BY adet DESC`
      )
      .all(...(subeId ? [subeId] : []))
      .reverse()
      .map((r) => [r.ilac_id, r])
  );
  let sql = `
    SELECT sk.ilac_id, SUM(sk.adet) AS adet, SUM(${netCiro()}) AS ciro, SUM(sk.alis_fiyati * sk.adet) AS maliyet
    FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id WHERE 1=1 ${kosul}`;
  if (subeId) (sql += ' AND sa.sube_id = ?'), params.push(subeId);
  sql += ' GROUP BY sk.ilac_id';
  const depolar = new Map();
  for (const r of db.prepare(sql).all(...params)) {
    const d = anaDepo.get(r.ilac_id);
    const ad = d ? d.firma_adi : 'Depo bilinmiyor (mal kabulü yok)';
    if (!depolar.has(ad)) depolar.set(ad, { depo: ad, urun_sayisi: 0, satilan_adet: 0, ciro: 0, maliyet: 0 });
    const x = depolar.get(ad);
    x.urun_sayisi += 1;
    x.satilan_adet += r.adet;
    x.ciro += r.ciro;
    x.maliyet += r.maliyet;
  }
  const r2 = (n) => Math.round(n * 100) / 100;
  const rows = [...depolar.values()]
    .map((x) => ({ ...x, ciro: r2(x.ciro), maliyet: r2(x.maliyet), kar: r2(x.ciro - x.maliyet), marj: x.ciro > 0 ? Math.round(((x.ciro - x.maliyet) / x.ciro) * 1000) / 10 : null }))
    .sort((a, b) => b.kar - a.kar);
  cikisYap(req, res, 'depo-kar-raporu', 'Depo Bazında Kâr Raporu', rows, [
    { alan: 'depo', baslik: 'Depo' },
    { alan: 'urun_sayisi', baslik: 'Ürün' },
    { alan: 'satilan_adet', baslik: 'Satılan Adet' },
    { alan: 'ciro', baslik: 'Ciro (TL)' },
    { alan: 'maliyet', baslik: 'Maliyet (TL)' },
    { alan: 'kar', baslik: 'Kâr (TL)' },
    { alan: 'marj', baslik: 'Marj %' }
  ]);
});

// 18. Urun tipi bazinda satis (ilac / dermokozmetik / takviye / medikal)
router.get('/urun-tipi', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);

  let sql = `
    SELECT COALESCE(i.urun_tipi, 'ilac') AS urun_tipi,
           SUM(sk.adet) AS toplam_adet,
           SUM(${netCiro()}) AS toplam_ciro,
           SUM(${netCiro()} - sk.alis_fiyati * sk.adet) AS brut_kar
    FROM satis_kalemleri sk
    JOIN satislar sa ON sa.id = sk.satis_id
    JOIN ilaclar i ON i.id = sk.ilac_id
    WHERE 1=1 ${kosul}
  `;
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  sql += ' GROUP BY urun_tipi ORDER BY toplam_ciro DESC';

  const rows = db.prepare(sql).all(...params);
  const toplamCiro = rows.reduce((t, r) => t + r.toplam_ciro, 0);
  const sonuc = rows.map((r) => ({
    ...r,
    urun_tipi_adi: URUN_TIPLERI[r.urun_tipi] || r.urun_tipi,
    ciro_payi: toplamCiro ? Math.round((r.toplam_ciro / toplamCiro) * 1000) / 10 : 0
  }));

  cikisYap(req, res, 'urun-tipi-raporu', 'Ürün Tipi Bazında Satış', sonuc, [
    { alan: 'urun_tipi_adi', baslik: 'Ürün Tipi' },
    { alan: 'toplam_adet', baslik: 'Satılan Adet' },
    { alan: 'toplam_ciro', baslik: 'Ciro (TL)' },
    { alan: 'ciro_payi', baslik: 'Ciro Payı (%)' },
    { alan: 'brut_kar', baslik: 'Brüt Kâr (TL)' }
  ]);
});

// Kampanya performansi: hangi kampanya kac kalemde kullanildi, ne kadar indirim verildi
router.get('/kampanya-performansi', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);
  let sql = `
    SELECT sk.kampanya_adi,
           COUNT(DISTINCT sk.satis_id) AS satis_adedi,
           SUM(sk.adet) AS toplam_adet,
           SUM(sk.kalem_indirimi) AS toplam_indirim,
           SUM(${netCiro()}) AS net_ciro,
           SUM(${netCiro()} - sk.alis_fiyati * sk.adet) AS brut_kar
    FROM satis_kalemleri sk
    JOIN satislar sa ON sa.id = sk.satis_id
    WHERE sk.kampanya_adi IS NOT NULL ${kosul}`;
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  sql += ' GROUP BY sk.kampanya_adi ORDER BY toplam_indirim DESC';
  cikisYap(req, res, 'kampanya-performansi', 'Kampanya Performansı', db.prepare(sql).all(...params), [
    { alan: 'kampanya_adi', baslik: 'Kampanya' },
    { alan: 'satis_adedi', baslik: 'Satış Adedi' },
    { alan: 'toplam_adet', baslik: 'Ürün Adedi' },
    { alan: 'toplam_indirim', baslik: 'Verilen İndirim (TL)' },
    { alan: 'net_ciro', baslik: 'Net Ciro (TL)' },
    { alan: 'brut_kar', baslik: 'Brüt Kâr (TL)' }
  ]);
});

// Olu stok: elde stogu olup son `gun` gun (varsayilan 90) hic satilmayan urunler
// ve bunlara bagli sermaye (alis fiyatiyla)
router.get('/olu-stok', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id) || req.user.sube_id;
  const gun = Math.min(730, Math.max(7, Number(req.query.gun) || 90));
  const rows = db
    .prepare(
      `SELECT i.id, i.ad, i.kategori, i.urun_tipi, s.stok, i.alis_fiyati,
              ROUND(s.stok * i.alis_fiyati, 2) AS bagli_sermaye,
              (SELECT MAX(${sqlYerelGun('sa.tarih')}) FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id
                WHERE sk.ilac_id = i.id AND sa.sube_id = s.sube_id) AS son_satis,
              (SELECT MIN(p.skt) FROM ilac_partileri p WHERE p.ilac_id = i.id AND p.sube_id = s.sube_id AND p.miktar > 0) AS en_yakin_skt
       FROM ilac_stok s
       JOIN ilaclar i ON i.id = s.ilac_id
       WHERE s.sube_id = ? AND s.stok > 0
         AND NOT EXISTS (SELECT 1 FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id
                          WHERE sk.ilac_id = i.id AND sa.sube_id = s.sube_id AND sa.tarih >= datetime('now', ?))
       ORDER BY bagli_sermaye DESC`
    )
    .all(subeId, `-${gun} days`)
    .map((r) => ({ ...r, son_satis: r.son_satis || 'Hic satilmadi', en_yakin_skt: r.en_yakin_skt || '-' }));

  cikisYap(req, res, 'olu-stok-raporu', `Olu Stok (${gun} gundur satilmayan)`, rows, [
    { alan: 'ad', baslik: 'Ürün' },
    { alan: 'kategori', baslik: 'Kategori' },
    { alan: 'stok', baslik: 'Stok' },
    { alan: 'son_satis', baslik: 'Son Satış' },
    { alan: 'en_yakin_skt', baslik: 'En Yakın SKT' },
    { alan: 'bagli_sermaye', baslik: 'Bağlı Sermaye (TL)' }
  ]);
});

// ABC analizi: urunler ciro payina gore siralanir; kumulatif %80'e kadar A,
// %95'e kadar B, kalani C (varsayilan son 90 gun)
router.get('/abc', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const baslangic = req.query.baslangic || yerelGun(-90);
  const { kosul, params } = tarihFiltresi(baslangic, req.query.bitis);
  let sql = `
    SELECT sk.ilac_id, i.ad, SUM(sk.adet) AS adet, SUM(${netCiro()}) AS ciro,
           SUM(${netCiro()} - sk.alis_fiyati * sk.adet) AS brut_kar
    FROM satis_kalemleri sk
    JOIN satislar sa ON sa.id = sk.satis_id
    JOIN ilaclar i ON i.id = sk.ilac_id
    WHERE 1=1 ${kosul}`;
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  sql += ' GROUP BY sk.ilac_id ORDER BY ciro DESC';
  const satirlar = db.prepare(sql).all(...params);
  const toplam = satirlar.reduce((t, r) => t + r.ciro, 0);
  let kumulatif = 0;
  const rows = satirlar.map((r) => {
    const pay = toplam ? (r.ciro / toplam) * 100 : 0;
    // Sinif, urunun kumulatife eklenmeden onceki konumuna gore verilir:
    // tek basina %80'i asan ilk urun de A olur
    const sinif = kumulatif < 80 ? 'A' : kumulatif < 95 ? 'B' : 'C';
    kumulatif += pay;
    return {
      ...r,
      ciro: Math.round(r.ciro * 100) / 100,
      brut_kar: Math.round(r.brut_kar * 100) / 100,
      pay: Math.round(pay * 10) / 10,
      kumulatif_pay: Math.round(kumulatif * 10) / 10,
      sinif
    };
  });
  cikisYap(req, res, 'abc-analizi', 'ABC Analizi', rows, [
    { alan: 'sinif', baslik: 'Sınıf' },
    { alan: 'ad', baslik: 'Ürün' },
    { alan: 'adet', baslik: 'Adet' },
    { alan: 'ciro', baslik: 'Ciro (TL)' },
    { alan: 'pay', baslik: 'Pay (%)' },
    { alan: 'kumulatif_pay', baslik: 'Kümülatif (%)' },
    { alan: 'brut_kar', baslik: 'Brüt Kâr (TL)' }
  ]);
});

// Tedarikci fiyat karsilastirma: mal kabullerdeki gercek birim maliyetler (MF dahil)
router.get('/tedarikci-fiyat', (req, res) => {
  // Alis kayitlari subeye aittir: yonetici disindakiler yalnizca kendi subesinin alimlarini gorur
  const subeId = resolveSubeId(req, req.query.sube_id) || null;
  const satirlar = db
    .prepare(
      `SELECT mkk.ilac_id, i.ad AS ilac_adi, mk.tedarikci_id, t.firma_adi AS tedarikci,
              COUNT(*) AS alim_sayisi, SUM(mkk.adet + mkk.mf) AS toplam_adet,
              ROUND(AVG(mkk.birim_maliyet), 2) AS ortalama_maliyet,
              MAX(mk.tarih) AS son_alim,
              (SELECT x.birim_maliyet FROM mal_kabul_kalemleri x JOIN mal_kabulleri y ON y.id = x.mal_kabul_id
                WHERE x.ilac_id = mkk.ilac_id AND y.tedarikci_id IS mk.tedarikci_id AND (?1 IS NULL OR y.sube_id = ?1) ORDER BY y.tarih DESC, x.id DESC LIMIT 1) AS son_maliyet
       FROM mal_kabul_kalemleri mkk
       JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id
       JOIN ilaclar i ON i.id = mkk.ilac_id
       LEFT JOIN tedarikciler t ON t.id = mk.tedarikci_id
       WHERE (?1 IS NULL OR mk.sube_id = ?1)
       GROUP BY mkk.ilac_id, mk.tedarikci_id
       ORDER BY i.ad, son_maliyet`
    )
    .all(subeId);
  const enUcuz = new Map();
  for (const r of satirlar) {
    if (!enUcuz.has(r.ilac_id) || r.son_maliyet < enUcuz.get(r.ilac_id)) enUcuz.set(r.ilac_id, r.son_maliyet);
  }
  const rows = satirlar.map((r) => {
    const min = enUcuz.get(r.ilac_id);
    return {
      ...r,
      tedarikci: r.tedarikci || 'Belirtilmemis',
      son_alim: String(r.son_alim).slice(0, 10),
      en_ucuz: r.son_maliyet === min ? 'Evet' : '',
      fark_yuzde: min ? Math.round(((r.son_maliyet - min) / min) * 1000) / 10 : 0
    };
  });
  cikisYap(req, res, 'tedarikci-fiyat-karsilastirma', 'Tedarikçi Fiyat Karşılaştırma', rows, [
    { alan: 'ilac_adi', baslik: 'Ürün' },
    { alan: 'tedarikci', baslik: 'Tedarikçi' },
    { alan: 'son_maliyet', baslik: 'Son Birim Maliyet (TL)' },
    { alan: 'ortalama_maliyet', baslik: 'Ortalama (TL)' },
    { alan: 'fark_yuzde', baslik: 'En Ucuzdan Fark (%)' },
    { alan: 'en_ucuz', baslik: 'En Ucuz' },
    { alan: 'alim_sayisi', baslik: 'Alim Sayisi' },
    { alan: 'son_alim', baslik: 'Son Alim' }
  ]);
});

// Saatlik yogunluk: haftanin gunu x saat (yerel saat) satis adedi ve cirosu
router.get('/yogunluk', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const gun = Math.min(365, Math.max(7, Number(req.query.gun) || 30));
  const fark = sqlSaatFarki();
  let sql = `
    SELECT CAST(strftime('%w', sa.tarih, ?) AS INTEGER) AS haftagunu,
           CAST(strftime('%H', sa.tarih, ?) AS INTEGER) AS saat,
           COUNT(*) AS adet, SUM(sa.toplam_tutar) AS ciro
    FROM satislar sa
    WHERE sa.tarih >= datetime('now', ?)`;
  const params = [fark, fark, `-${gun} days`];
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  sql += ' GROUP BY haftagunu, saat';
  // Pazartesi ilk satir: SQLite %w pazar=0 verir
  const matris = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ adet: 0, ciro: 0 })));
  let enYogun = null;
  for (const r of db.prepare(sql).all(...params)) {
    const satir = (r.haftagunu + 6) % 7;
    matris[satir][r.saat] = { adet: r.adet, ciro: Math.round(r.ciro * 100) / 100 };
    if (!enYogun || r.adet > enYogun.adet) enYogun = { gun: satir, saat: r.saat, adet: r.adet };
  }
  res.json({ gun, saat_farki: fark, matris, en_yogun: enYogun });
});

// Iade raporu
router.get('/iadeler', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);
  let sql = `
    SELECT i.id, i.tarih, i.satis_id, i.toplam_tutar, i.odeme_tipi, i.neden,
           CASE WHEN i.stoga_alindi = 1 THEN 'Evet' ELSE 'Hayir' END AS stoga_alindi,
           u.ad_soyad AS kullanici_adi,
           (SELECT GROUP_CONCAT(ik.ilac_adi || ' x' || ik.adet, ', ') FROM iade_kalemleri ik WHERE ik.iade_id = i.id) AS urunler
    FROM iadeler i
    LEFT JOIN kullanicilar u ON u.id = i.kullanici_id
    WHERE 1=1 ${kosul.replace(/sa\.tarih/g, 'i.tarih')}`;
  if (subeId) {
    sql += ' AND i.sube_id = ?';
    params.push(subeId);
  }
  sql += ' ORDER BY i.tarih DESC';
  cikisYap(req, res, 'iade-raporu', 'İade Raporu', db.prepare(sql).all(...params), [
    { alan: 'id', baslik: 'İade No' },
    { alan: 'tarih', baslik: 'Tarih' },
    { alan: 'satis_id', baslik: 'Satış No' },
    { alan: 'urunler', baslik: 'Urunler' },
    { alan: 'toplam_tutar', baslik: 'Tutar (TL)' },
    { alan: 'odeme_tipi', baslik: 'Ödeme' },
    { alan: 'stoga_alindi', baslik: 'Stoga Alindi' },
    { alan: 'neden', baslik: 'Neden' },
    { alan: 'kullanici_adi', baslik: 'Kullanıcı' }
  ]);
});

// Parti bazli SKT raporu: onumuzdeki N gun icinde (varsayilan 180) SKT'si dolacak
// veya dolmus, elde stogu kalan lotlar ve bunlarin alis maliyeti
router.get('/parti-skt', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const gun = Math.min(3650, Math.max(1, Number(req.query.gun) || 180));
  const sinir = yerelGun(gun);

  let sql = `
    SELECT p.id AS parti_id, i.ad AS ilac_adi, p.parti_no, p.skt, p.miktar,
           sb.ad AS sube_adi, ROUND(p.miktar * i.alis_fiyati, 2) AS alis_degeri,
           CAST(julianday(p.skt) - julianday(?) AS INTEGER) AS kalan_gun
    FROM ilac_partileri p
    JOIN ilaclar i ON i.id = p.ilac_id
    JOIN subeler sb ON sb.id = p.sube_id
    WHERE p.miktar > 0 AND p.skt IS NOT NULL AND p.skt <= ?`;
  const params = [yerelGun(), sinir];
  if (subeId) {
    sql += ' AND p.sube_id = ?';
    params.push(subeId);
  }
  sql += ' ORDER BY p.skt, i.ad';
  const rows = db.prepare(sql).all(...params).map((r) => ({ ...r, parti_no: r.parti_no || '-' }));

  cikisYap(req, res, 'parti-skt-raporu', 'Parti Bazli SKT Raporu', rows, [
    { alan: 'ilac_adi', baslik: 'Ürün' },
    { alan: 'parti_no', baslik: 'Parti No' },
    { alan: 'sube_adi', baslik: 'Şube' },
    { alan: 'skt', baslik: 'SKT' },
    { alan: 'kalan_gun', baslik: 'Kalan Gün' },
    { alan: 'miktar', baslik: 'Miktar' },
    { alan: 'alis_degeri', baslik: 'Alış Değeri (TL)' }
  ]);
});

// Tedarikci bazinda alim: mal kabul tutari, kutu ve MF orani
router.get('/tedarikci-alim', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const params = [];
  let kosul = '';
  if (req.query.baslangic) {
    kosul += ` AND ${sqlYerelGun('mk.tarih')} >= ?`;
    params.push(req.query.baslangic);
  }
  if (req.query.bitis) {
    kosul += ` AND ${sqlYerelGun('mk.tarih')} <= ?`;
    params.push(req.query.bitis);
  }
  if (subeId) {
    kosul += ' AND mk.sube_id = ?';
    params.push(subeId);
  }
  const rows = db
    .prepare(
      `SELECT COALESCE(t.firma_adi, 'Tedarikçisiz') AS tedarikci, COUNT(DISTINCT mk.id) AS fatura_sayisi,
              SUM(k.adet) AS kutu, SUM(k.mf) AS mf, ROUND(SUM(k.adet * k.alis_fiyati), 2) AS tutar
       FROM mal_kabulleri mk
       JOIN mal_kabul_kalemleri k ON k.mal_kabul_id = mk.id
       LEFT JOIN tedarikciler t ON t.id = mk.tedarikci_id
       WHERE 1=1 ${kosul}
       GROUP BY mk.tedarikci_id ORDER BY tutar DESC`
    )
    .all(...params)
    .map((r) => ({ ...r, mf_orani: r.kutu ? Math.round((r.mf / r.kutu) * 1000) / 10 : 0 }));
  cikisYap(req, res, 'tedarikci-alim-raporu', 'Tedarikçi Bazında Alım', rows, [
    { alan: 'tedarikci', baslik: 'Tedarikçi' },
    { alan: 'fatura_sayisi', baslik: 'Fatura' },
    { alan: 'kutu', baslik: 'Kutu' },
    { alan: 'mf', baslik: 'MF (bedelsiz)' },
    { alan: 'mf_orani', baslik: 'MF Oranı (%)' },
    { alan: 'tutar', baslik: 'Alım Tutarı (TL)' }
  ]);
});

// Stok yaslandirma: elde kalan partilerin depoda bekleme suresi ve bagli sermaye
router.get('/stok-yaslandirma', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const rows = db
    .prepare(
      `SELECT i.ad, p.parti_no, p.skt, p.miktar, p.giris_tarihi,
              CAST(julianday('now') - julianday(p.giris_tarihi) AS INTEGER) AS bekleme_gun,
              ROUND(p.miktar * i.alis_fiyati, 2) AS maliyet
       FROM ilac_partileri p JOIN ilaclar i ON i.id = p.ilac_id
       WHERE p.miktar > 0 ${subeId ? 'AND p.sube_id = ?' : ''}
       ORDER BY bekleme_gun DESC, i.ad`
    )
    .all(...(subeId ? [subeId] : []))
    .map((r) => ({
      ...r,
      giris_tarihi: r.giris_tarihi.slice(0, 10),
      dilim: r.bekleme_gun <= 30 ? '0-30 gün' : r.bekleme_gun <= 90 ? '31-90 gün' : r.bekleme_gun <= 180 ? '91-180 gün' : '180+ gün'
    }));
  cikisYap(req, res, 'stok-yaslandirma', 'Stok Yaşlandırma', rows, [
    { alan: 'dilim', baslik: 'Dilim' },
    { alan: 'ad', baslik: 'Ürün' },
    { alan: 'parti_no', baslik: 'Parti' },
    { alan: 'giris_tarihi', baslik: 'Giriş' },
    { alan: 'bekleme_gun', baslik: 'Bekleme (gün)' },
    { alan: 'miktar', baslik: 'Adet' },
    { alan: 'maliyet', baslik: 'Maliyet (TL)' },
    { alan: 'skt', baslik: 'SKT' }
  ]);
});

module.exports = router;
module.exports.urunKar = urunKar;
module.exports.personelPerformansi = personelPerformansi;
