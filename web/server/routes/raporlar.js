const express = require('express');
const { iptalsizSatis, iptalsizIade } = require('../satisIptali');
const { db, ayarOku } = require('../db');
const { depoKiyasi, donemMaliyetDegisimleri, esikOku } = require('../alisGecmisi');
const { rotaYanitla } = require('../alisStokAnalizi');
const { sendCsv, sendPdf } = require('../export');
const { URUN_TIPLERI, RECETE_TURLERI, KONTROLLU_TURLER } = require('../sabitler');
const { sqlSaatFarki, yerelDamga, yerelDamgaliSatir, yerelGun, sqlYerelGun, sqlDizinliYerelGunAraligi } = require('../zaman');

const router = express.Router();

// Kalemin gercek cirosu (satis geneli indirim ve puan dahil): server/netCiro.js
const { netCiro } = require('../netCiro');
const { sayfaIstendi, tutarliSayfa, sayfaBilgisi, aramaMetni, diziSayfasi, sirala } = require('../sayfalama');

function resolveSubeId(req, queryValue) {
  if (req.user.rol === 'admin' && queryValue) {
    return queryValue === 'all' ? null : Number(queryValue);
  }
  return req.user.sube_id;
}

function gunAraligiKosulu(alan, baslangic, bitis) {
  if (baslangic && bitis) {
    return { kosul: sqlDizinliYerelGunAraligi(alan), params: [baslangic, bitis, baslangic, bitis] };
  }
  if (baslangic) {
    return { kosul: sqlDizinliYerelGunAraligi(alan, { bas: true, bit: false }), params: [baslangic, baslangic] };
  }
  if (bitis) {
    return { kosul: sqlDizinliYerelGunAraligi(alan, { bas: false, bit: true }), params: [bitis, bitis] };
  }
  return { kosul: '', params: [] };
}

function tarihFiltresi(baslangic, bitis) {
  // Iptal edilen satis hicbir satis raporuna girmez
  const kosullar = [iptalsizSatis('sa')];
  const { kosul, params } = gunAraligiKosulu('sa.tarih', baslangic, bitis);
  if (kosul) kosullar.push(kosul);
  return { kosul: ' AND ' + kosullar.join(' AND '), params };
}

// Ayni donem kosulunun iadeler (i) karsiligi: satis iptalinin iade satiri da disarida kalir
const iadeKosulu = (kosul) => kosul.replace(/sa\.tarih/g, 'i.tarih').replace(iptalsizSatis('sa'), iptalsizIade('i'));

const r2 = (n) => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return Object.is(v, -0) ? 0 : v;
};

function csvSatirlariBicimle(rows, columns) {
  const tutarAlanlari = new Set(
    columns
      .filter((c) => c.tutar || /\(TL\)|Maliyet|Fark \(/.test(c.baslik))
      .map((c) => c.alan)
  );
  return rows.map((row) => {
    const kopya = { ...row };
    for (const c of columns) {
      const v = kopya[c.alan];
      if (typeof v !== 'number' || !Number.isFinite(v)) continue;
      if (tutarAlanlari.has(c.alan)) {
        kopya[c.alan] = r2(v).toFixed(2).replace('.', ',');
      } else if (!Number.isInteger(v)) {
        kopya[c.alan] = String(r2(v)).replace('.', ',');
      } else if (Object.is(v, -0)) {
        kopya[c.alan] = 0;
      }
    }
    return kopya;
  });
}

function cikisYap(req, res, filename, title, rows, columns) {
  const format = req.query.format || 'json';
  // Ekran UTC damgasını yerel saate çevirir; dosyada da aynı saat yazsın
  if (format !== 'json') rows = rows.map(yerelDamgaliSatir);
  if (format === 'csv') return sendCsv(res, filename + '.csv', csvSatirlariBicimle(rows, columns), columns);
  if (format === 'pdf') return sendPdf(res, filename + '.pdf', title, csvSatirlariBicimle(rows, columns), columns);
  return res.json(rows);
}

// 11. Gun/hafta/ay satis raporu
router.get('/satis', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const periyot = req.query.periyot || 'gunluk';
  const gun = (...ek) => `date(sa.tarih, '${sqlSaatFarki()}'${ek.map((e) => `, '${e}'`).join('')})`;
  // Hafta pazartesiden pazara tarih aralığıyla adlandırılır: yıl içinde sayılan hafta numarası yılbaşı haftasını ikiye böler
  const donem = periyot === 'haftalik' ? `${gun('weekday 0', '-6 days')} || ' – ' || ${gun('weekday 0')}`
    : `strftime('${periyot === 'aylik' ? '%Y-%m' : '%Y-%m-%d'}', sa.tarih, '${sqlSaatFarki()}')`;
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);

  let sql = `
    SELECT ${donem} AS donem, COUNT(*) AS satis_adedi, SUM(sa.toplam_tutar) AS toplam_ciro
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
  const sql = `
    WITH parti_skt AS (
      SELECT ilac_id, MIN(skt) AS skt
      FROM ilac_partileri
      WHERE miktar > 0 ${subeId ? 'AND sube_id = ?' : ''}
      GROUP BY ilac_id
    )
    SELECT i.id, i.ad, i.kritik_stok, COALESCE(SUM(s.stok), 0) AS stok, p.skt
    FROM ilaclar i
    LEFT JOIN ilac_stok s ON s.ilac_id = i.id ${subeId ? 'AND s.sube_id = ?' : ''}
    LEFT JOIN parti_skt p ON p.ilac_id = i.id
    GROUP BY i.id
    ORDER BY i.ad`;
  const rows = db.prepare(sql).all(...(subeId ? [subeId, subeId] : []));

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
  sql += ' GROUP BY 1'; // "tarih" yazılırsa saniyeli sütuna göre gruplar, günün yalnız son satışı kalır

  const satisSatirlari = db.prepare(sql).all(...params);

  // Mal alimi (tedarik) gideri satis maliyetinde zaten vardir; muhasebe ozeti gibi ikinci kez dusulmez
  const giderKosullar = ["kategori <> 'tedarik'"];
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
  const giderWhere = ' WHERE ' + giderKosullar.join(' AND ');
  const giderSatirlari = db
    .prepare(`SELECT tarih, SUM(tutar) AS toplam_gider FROM giderler${giderWhere} GROUP BY tarih`)
    .all(...giderParams);

  // Iadeler: iade tutari ciroyu azaltir; stoga geri alinan urunun maliyeti geri kazanilir,
  // stoga alinamayan (hasarli/acilmis) urunun maliyeti zarar olarak kalir.
  const iadeKosul = iadeKosulu(kosul);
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
  iadeSql += ' GROUP BY 1';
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
    .map((r) => ({
      ...r,
      toplam_satis: r2(r.toplam_satis),
      toplam_iade: r2(r.toplam_iade),
      toplam_maliyet: r2(r.toplam_maliyet),
      kar: r2(r.kar),
      toplam_gider: r2(r.toplam_gider),
      net_kar: r2(r.kar - r.toplam_gider)
    }))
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
    SELECT h.tarih, h.ilac_id, i.ad AS ilac_adi, i.recete_turu AS ilac_recete, h.tip, h.adet, h.aciklama,
           COALESCE(st.stok, 0) AS stok, sa.id AS satis_id, sa.recete_no, sa.doktor_adi, sa.hasta_tc,
           m.ad_soyad AS hasta
    FROM stok_hareketleri h
    JOIN ilaclar i ON i.id = h.ilac_id
    LEFT JOIN ilac_stok st ON st.ilac_id = h.ilac_id AND st.sube_id = h.sube_id
    LEFT JOIN satislar sa ON sa.id = CAST(substr(h.aciklama, 8) AS INTEGER)
      AND h.tip = 'cikis' AND substr(h.aciklama, 1, 7) IN ('Satis #', 'Satış #')
      AND instr(h.aciklama, char(0)) = 0
      AND substr(h.aciklama, 8) <> '' AND substr(h.aciklama, 8) NOT GLOB '*[^0-9]*'
    LEFT JOIN musteriler m ON m.id = sa.musteri_id
    WHERE h.sube_id = ? AND i.recete_turu IN (${yer})`;
  const params = [subeId, ...KONTROLLU_TURLER];
  const { kosul: tarihKosul, params: tarihParams } = gunAraligiKosulu('h.tarih', req.query.baslangic, req.query.bitis);
  if (tarihKosul) {
    sql += ` AND ${tarihKosul}`;
    params.push(...tarihParams);
  }
  sql += ' ORDER BY i.ad, h.tarih, h.id';
  const hareketler = db.prepare(sql).all(...params);

  // Donem oncesi bakiye: mevcut stoktan donem icindeki ve donemden sonraki net hareket cikarilir
  const netDonem = {};
  if (req.query.bitis) {
    const sonrakiler = db.prepare(`SELECT h.ilac_id, SUM(CASE WHEN h.tip = 'giris' THEN h.adet ELSE -h.adet END) AS net
      FROM stok_hareketleri h JOIN ilaclar i ON i.id = h.ilac_id
      WHERE h.sube_id = ? AND i.recete_turu IN (${yer})
        AND h.tarih >= COALESCE(date(?, '-2 days'), '') AND ${sqlYerelGun('h.tarih')} > ? GROUP BY h.ilac_id`)
      .all(subeId, ...KONTROLLU_TURLER, req.query.bitis, req.query.bitis);
    for (const s of sonrakiler) netDonem[s.ilac_id] = s.net;
  }
  for (const h of hareketler) netDonem[h.ilac_id] = (netDonem[h.ilac_id] || 0) + (h.tip === 'giris' ? h.adet : -h.adet);
  const bakiye = {};

  const rows = hareketler.map((h) => {
    if (bakiye[h.ilac_id] === undefined) {
      bakiye[h.ilac_id] = h.stok - netDonem[h.ilac_id];
    }
    bakiye[h.ilac_id] += h.tip === 'giris' ? h.adet : -h.adet;
    return {
      tarih: h.tarih,
      ilac_adi: h.ilac_adi,
      recete_rengi: RECETE_TURLERI[h.ilac_recete],
      giris: h.tip === 'giris' ? h.adet : '',
      cikis: h.tip === 'cikis' ? h.adet : '',
      bakiye: bakiye[h.ilac_id],
      aciklama: h.aciklama || '',
      recete_no: h.satis_id === null ? '' : h.recete_no,
      doktor: h.satis_id === null ? '' : h.doktor_adi,
      hasta: h.hasta || '',
      hasta_tc: h.hasta_tc || ''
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
              sa.toplam_tutar, m.ad_soyad AS hasta,
              COALESCE(GROUP_CONCAT(sk.ilac_adi || ' x' || sk.adet, ', ' ORDER BY sk.id), '') AS ilaclar
       FROM satislar sa
       LEFT JOIN musteriler m ON m.id = sa.musteri_id
       LEFT JOIN satis_kalemleri sk ON sk.satis_id = sa.id
       WHERE (sa.sgk_recete = 1 OR sa.recete_no IS NOT NULL) ${kosul} AND sa.sube_id = ?
       GROUP BY sa.id
       ORDER BY sa.tarih, sa.id`
    )
    .all(...params, subeId);
  const rows = satislar.map((s, i) => ({
    sira: i + 1,
    tarih: s.tarih,
    recete_no: s.recete_no || '',
    recete_turu: RECETE_TURLERI[s.recete_turu] || s.recete_turu || 'Normal',
    recete_tarihi: s.recete_tarihi || '',
    hasta: s.hasta || '',
    hasta_tc: s.hasta_tc || '',
    doktor: s.doktor_adi || '',
    ilaclar: s.ilaclar,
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
  const kalemliSatislar = db
    .prepare(
      `SELECT sa.id, sa.doktor_adi, sa.toplam_tutar, sa.tarih, sk.ilac_adi, sk.adet
       FROM satislar sa
       LEFT JOIN satis_kalemleri sk ON sk.satis_id = sa.id
       WHERE sa.doktor_adi IS NOT NULL AND trim(sa.doktor_adi) <> '' ${kosul} AND sa.sube_id = ?
       ORDER BY sa.tarih, sa.id, sk.id`
    )
    .all(...params, subeId);
  const gruplar = new Map();
  let sonSatisId;
  let grup;
  for (const s of kalemliSatislar) {
    if (s.id !== sonSatisId) {
      const ad = s.doktor_adi.replace(/\s+/g, ' ').trim();
      const anahtar = ad.toLocaleUpperCase('tr-TR');
      grup = gruplar.get(anahtar) || { doktor: ad, recete: 0, ciro: 0, son: '', ilaclar: new Map() };
      grup.recete++;
      grup.ciro += s.toplam_tutar;
      if (s.tarih > grup.son) grup.son = s.tarih;
      gruplar.set(anahtar, grup);
      sonSatisId = s.id;
    }
    if (s.ilac_adi !== null) grup.ilaclar.set(s.ilac_adi, (grup.ilaclar.get(s.ilac_adi) || 0) + s.adet);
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

// 17. Personel satis performans raporu: calisanin yaptigi satisi olcer, iadeler dusulmez (basliklar "iade oncesi" der)
function personelPerformansi(subeId, baslangic, bitis) {
  const { kosul, params } = tarihFiltresi(baslangic, bitis);
  let sql = `
    WITH satis_ozeti AS (
      SELECT sa.kullanici_id, sa.toplam_tutar,
             SUM(${netCiro('k')} - k.alis_fiyati * k.adet) AS brut_kar,
             COUNT(CASE WHEN k.oneri = 1 THEN 1 END) AS oneri_adedi,
             SUM(CASE WHEN k.oneri = 1 THEN ${netCiro('k')} END) AS oneri_cirosu,
             COUNT(k.id) AS sepet_kalem
      FROM satislar sa
      LEFT JOIN satis_kalemleri k ON k.satis_id = sa.id
      WHERE sa.kullanici_id IS NOT NULL ${kosul}
  `;
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  sql += `
      GROUP BY sa.id
    )
    SELECT u.ad_soyad AS personel, u.rol,
           COUNT(*) AS satis_adedi,
           ROUND(SUM(s.toplam_tutar), 2) AS toplam_ciro,
           ROUND(AVG(s.toplam_tutar), 2) AS ortalama_sepet,
           ROUND(SUM(s.brut_kar), 2) AS brut_kar,
           SUM(s.oneri_adedi) AS oneri_adedi,
           ROUND(COALESCE(SUM(s.oneri_cirosu), 0), 2) AS oneri_cirosu,
           ROUND(AVG(s.sepet_kalem), 2) AS sepet_kalem
    FROM satis_ozeti s
    JOIN kullanicilar u ON u.id = s.kullanici_id
    GROUP BY s.kullanici_id
    ORDER BY toplam_ciro DESC`;

  return db.prepare(sql).all(...params);
}
router.get('/personel-performans', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const rows = personelPerformansi(subeId, req.query.baslangic, req.query.bitis);
  cikisYap(req, res, 'personel-performans-raporu', 'Personel Satış Performans Raporu', rows, [
    { alan: 'personel', baslik: 'Personel' },
    { alan: 'rol', baslik: 'Rol' },
    { alan: 'satis_adedi', baslik: 'Satış Adedi' },
    { alan: 'toplam_ciro', baslik: 'İade Öncesi Ciro (TL)' },
    { alan: 'ortalama_sepet', baslik: 'Ortalama Sepet (TL)' },
    { alan: 'sepet_kalem', baslik: 'Sepet Başına Ürün' },
    { alan: 'brut_kar', baslik: 'İade Öncesi Brüt Kâr (TL)' },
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
  let iadeSql = `SELECT ik.ilac_id, MAX(ik.ilac_adi) AS ilac_adi, SUM(ik.adet) AS adet, SUM(ik.tutar) AS tutar,
      SUM(CASE WHEN i.stoga_alindi = 1 THEN ik.alis_fiyati * ik.adet ELSE 0 END) AS geri_maliyet
    FROM iade_kalemleri ik JOIN iadeler i ON i.id = ik.iade_id WHERE 1=1 ${iadeKosulu(iade.kosul)}`;
  if (subeId) (iadeSql += ' AND i.sube_id = ?'), iade.params.push(subeId);
  const iadeler = new Map(db.prepare(iadeSql + ' GROUP BY ik.ilac_id').all(...iade.params).map((r) => [r.ilac_id, r]));
  // Satis ve iade farkli rapor donemlerine dusebilir; satisi olmayan iadeleri de goster.
  const satisUrunleri = new Set(satirlar.map((r) => r.ilac_id));
  for (const i of iadeler.values()) {
    if (!satisUrunleri.has(i.ilac_id)) {
      satirlar.push({ ilac_id: i.ilac_id, ilac_adi: i.ilac_adi, adet: 0, ciro: 0, maliyet: 0, zararina_adet: 0 });
    }
  }
  return satirlar
    .map((r) => {
      const i = iadeler.get(r.ilac_id);
      const ciro = r.ciro - (i ? i.tutar : 0);
      const maliyet = r.maliyet - (i ? i.geri_maliyet : 0);
      // Adet satılan eksi iade edilendir; iade satıştan fazlaysa sıfırda kalır (para tutarları eksiye iner)
      const adet = Math.max(0, r.adet - (i ? i.adet : 0));
      const kar = r2(ciro - maliyet);
      const marj = ciro > 0.005 ? Math.round((1000 * (ciro - maliyet)) / ciro) / 10 : null;
      return { ...r, adet, ciro: r2(ciro), maliyet: r2(maliyet), kar, marj, iade: r2(i ? i.tutar : 0),
        durum: !satisUrunleri.has(r.ilac_id) ? 'Yalnız iade' : kar < -0.005 ? 'ZARAR' : r.zararina_adet > 0 ? 'Kısmen zarar' : marj !== null && marj < 10 ? 'Düşük marj' : '' };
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

// Depo bazinda kar: her satis satiri, satis tarihinden onceki en son mal kabul kaydinin deposuna baglanir;
// satis oncesi mal kabulu yoksa "Depo bilinmiyor (mal kabulü yok)" altinda toplanir.
router.get('/depo-kar', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);
  const depoAdi = (kalem) => `(SELECT t.firma_adi
              FROM mal_kabul_kalemleri mkk
              JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id
              JOIN tedarikciler t ON t.id = mk.tedarikci_id
             WHERE mkk.ilac_id = ${kalem}.ilac_id
               AND mk.geri_alma_tarihi IS NULL
               AND mk.tarih <= sa.tarih
               ${subeId ? 'AND mk.sube_id = sa.sube_id' : ''}
             ORDER BY mk.tarih DESC, mkk.id DESC
             LIMIT 1) AS depo_adi`;
  let sql = `
    SELECT sk.ilac_id, sk.adet, ${netCiro()} AS ciro, sk.alis_fiyati * sk.adet AS maliyet, ${depoAdi('sk')}
    FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id WHERE 1=1 ${kosul}`;
  // Iade, satildigi depodan duser (urun-kar ve kar-zarar raporuyla ayni kural); satilan adet satis adedi kalir
  let iadeSql = `
    SELECT ik.ilac_id, 0 AS adet, -ik.tutar AS ciro,
           CASE WHEN i.stoga_alindi = 1 THEN -ik.alis_fiyati * ik.adet ELSE 0 END AS maliyet, ${depoAdi('ik')}
    FROM iade_kalemleri ik JOIN iadeler i ON i.id = ik.iade_id JOIN satislar sa ON sa.id = i.satis_id WHERE 1=1 ${iadeKosulu(kosul)}`;
  const iadeParams = [...params];
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
    iadeSql += ' AND i.sube_id = ?';
    iadeParams.push(subeId);
  }
  const depolar = new Map();
  for (const r of [...db.prepare(sql).all(...params), ...db.prepare(iadeSql).all(...iadeParams)]) {
    const ad = r.depo_adi || 'Depo bilinmiyor (mal kabulü yok)';
    if (!depolar.has(ad)) depolar.set(ad, { depo: ad, urunler: new Set(), satilan_adet: 0, ciro: 0, maliyet: 0 });
    const x = depolar.get(ad);
    x.urunler.add(r.ilac_id);
    x.satilan_adet += r.adet;
    x.ciro += r.ciro;
    x.maliyet += r.maliyet;
  }
  const rows = [...depolar.values()]
    .map(({ urunler, ...x }) => ({
      ...x,
      urun_sayisi: urunler.size,
      ciro: r2(x.ciro),
      maliyet: r2(x.maliyet),
      kar: r2(x.ciro - x.maliyet),
      marj: x.ciro > 0 ? Math.round(((x.ciro - x.maliyet) / x.ciro) * 1000) / 10 : null
    }))
    .sort((a, b) => b.kar - a.kar);
  cikisYap(req, res, 'depo-kar-raporu', 'Depo Bazında Kâr Raporu (satış öncesi son mal kabule göre)', rows, [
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
  const satislar = db.prepare(sql + ' GROUP BY 1').all(...params);

  // Iade ciroyu azaltir; stoga alinan urunun maliyeti geri kazanilir, adet sifirin altina inmez (urun-kar ile ayni kural)
  const iade = tarihFiltresi(req.query.baslangic, req.query.bitis);
  let iadeSql = `
    SELECT COALESCE(il.urun_tipi, 'ilac') AS urun_tipi, SUM(ik.adet) AS toplam_adet, SUM(ik.tutar) AS toplam_ciro,
           SUM(ik.tutar - CASE WHEN i.stoga_alindi = 1 THEN ik.alis_fiyati * ik.adet ELSE 0 END) AS brut_kar
    FROM iade_kalemleri ik JOIN iadeler i ON i.id = ik.iade_id JOIN ilaclar il ON il.id = ik.ilac_id
    WHERE 1=1 ${iadeKosulu(iade.kosul)}`;
  if (subeId) (iadeSql += ' AND i.sube_id = ?'), iade.params.push(subeId);
  const tipler = new Map(satislar.map((r) => [r.urun_tipi, r]));
  for (const i of db.prepare(iadeSql + ' GROUP BY 1').all(...iade.params)) {
    const r = tipler.get(i.urun_tipi) || { urun_tipi: i.urun_tipi, toplam_adet: 0, toplam_ciro: 0, brut_kar: 0 };
    tipler.set(i.urun_tipi, {
      ...r, toplam_adet: Math.max(0, r.toplam_adet - i.toplam_adet), toplam_ciro: r.toplam_ciro - i.toplam_ciro, brut_kar: r.brut_kar - i.brut_kar
    });
  }
  const rows = [...tipler.values()].sort((a, b) => b.toplam_ciro - a.toplam_ciro);
  const toplamCiro = rows.reduce((t, r) => t + r.toplam_ciro, 0);
  const sonuc = rows.map((r) => ({
    ...r,
    toplam_ciro: r2(r.toplam_ciro),
    brut_kar: r2(r.brut_kar),
    urun_tipi_adi: URUN_TIPLERI[r.urun_tipi] || r.urun_tipi,
    ciro_payi: toplamCiro > 0.005 ? Math.round((r.toplam_ciro / toplamCiro) * 1000) / 10 : 0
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
      `WITH son_satislar AS (
         SELECT sk.ilac_id, MAX(sa.tarih) AS son_zaman, MAX(${sqlYerelGun('sa.tarih')}) AS son_satis
         FROM satislar sa
         JOIN satis_kalemleri sk ON sk.satis_id = sa.id
         WHERE sa.sube_id = ?1 AND ${iptalsizSatis('sa')}
         GROUP BY sk.ilac_id
       ), parti_skt AS (
         SELECT ilac_id, MIN(skt) AS en_yakin_skt
         FROM ilac_partileri
         WHERE sube_id = ?1 AND miktar > 0
         GROUP BY ilac_id
       )
       SELECT i.id, i.ad, i.kategori, i.urun_tipi, s.stok, i.alis_fiyati,
              ROUND(s.stok * i.alis_fiyati, 2) AS bagli_sermaye,
              ss.son_satis, p.en_yakin_skt
       FROM ilac_stok s
       JOIN ilaclar i ON i.id = s.ilac_id
       LEFT JOIN son_satislar ss ON ss.ilac_id = i.id
       LEFT JOIN parti_skt p ON p.ilac_id = i.id
       WHERE s.sube_id = ?1 AND s.stok > 0
         AND (ss.son_zaman IS NULL OR ss.son_zaman < datetime('now', ?))
       ORDER BY bagli_sermaye DESC`
    )
    .all(subeId, `-${gun} days`)
    .map((r) => ({ ...r, son_satis: r.son_satis || 'Hiç satılmadı', en_yakin_skt: r.en_yakin_skt || '-' }));

  cikisYap(req, res, 'olu-stok-raporu', `Ölü Stok (${gun} gündür satılmayan)`, rows, [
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
    SELECT sk.ilac_id, i.ad, i.barkod, SUM(sk.adet) AS adet, SUM(${netCiro()}) AS ciro,
           SUM(${netCiro()} - sk.alis_fiyati * sk.adet) AS brut_kar
    FROM satis_kalemleri sk
    JOIN satislar sa ON sa.id = sk.satis_id
    JOIN ilaclar i ON i.id = sk.ilac_id
    WHERE 1=1 ${kosul}`;
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  sql += ' GROUP BY sk.ilac_id ORDER BY ciro DESC, sk.ilac_id';
  const sayfali = sayfaIstendi(req.query) && (!req.query.format || req.query.format === 'json');
  const satirlar = db.prepare(sql).all(...params);
  const toplam = satirlar.reduce((t, r) => t + r.ciro, 0);
  const q = sayfali ? aramaMetni(req.query) : '';
  let kumulatif = 0;
  const rows = satirlar.flatMap(({ barkod, ...r }) => {
    const pay = toplam ? (r.ciro / toplam) * 100 : 0;
    // Sinif, urunun kumulatife eklenmeden onceki konumuna gore verilir:
    // tek basina %80'i asan ilk urun de A olur
    const sinif = kumulatif < 80 ? 'A' : kumulatif < 95 ? 'B' : 'C';
    kumulatif += pay;
    if (q && !r.ad.toLocaleLowerCase('tr-TR').includes(q) && !barkod?.toLocaleLowerCase('tr-TR').includes(q)) return [];
    return [{
      ...r,
      ciro: Math.round(r.ciro * 100) / 100,
      brut_kar: Math.round(r.brut_kar * 100) / 100,
      pay: Math.round(pay * 10) / 10,
      kumulatif_pay: Math.round(kumulatif * 10) / 10,
      sinif
    }];
  });
  if (sayfali) {
    if (req.query.sirala === 'ad' || req.query.sirala === 'ad_ters') sirala(rows, 'ad', req.query.sirala === 'ad' ? 1 : -1);
    if (req.query.sirala === 'adet') sirala(rows, 'adet', -1);
    const sayfa = tutarliSayfa(req.query, () => rows.map((r) => r.ilac_id));
    return res.json({ ...diziSayfasi(rows, sayfa), ...sayfaBilgisi(sayfa) });
  }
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
      `WITH alimlar AS (
         SELECT mkk.ilac_id, mk.tedarikci_id, mkk.adet + mkk.mf AS adet, mkk.birim_maliyet, mk.tarih,
                ROW_NUMBER() OVER (
                  PARTITION BY mkk.ilac_id, mk.tedarikci_id ORDER BY mk.tarih DESC, mkk.id DESC
                ) AS sira
         FROM mal_kabul_kalemleri mkk
         JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id
         WHERE mk.geri_alma_tarihi IS NULL ${subeId ? 'AND mk.sube_id = ?' : ''}
       )
       SELECT a.ilac_id, i.ad AS ilac_adi, a.tedarikci_id, t.firma_adi AS tedarikci,
              COUNT(*) AS alim_sayisi, SUM(a.adet) AS toplam_adet,
              ROUND(AVG(a.birim_maliyet), 2) AS ortalama_maliyet,
              MAX(a.tarih) AS son_alim,
              MAX(CASE WHEN a.sira = 1 THEN a.birim_maliyet END) AS son_maliyet
       FROM alimlar a
       JOIN ilaclar i ON i.id = a.ilac_id
       LEFT JOIN tedarikciler t ON t.id = a.tedarikci_id
       GROUP BY a.ilac_id, a.tedarikci_id
       ORDER BY i.ad, son_maliyet`
    )
    .all(...(subeId ? [subeId] : []));
  const enUcuz = new Map();
  for (const r of satirlar) {
    if (!enUcuz.has(r.ilac_id) || r.son_maliyet < enUcuz.get(r.ilac_id)) enUcuz.set(r.ilac_id, r.son_maliyet);
  }
  const rows = satirlar.map((r) => {
    const min = enUcuz.get(r.ilac_id);
    return {
      ...r,
      tedarikci: r.tedarikci || 'Belirtilmemiş',
      son_alim: String(yerelDamga(r.son_alim)).slice(0, 10),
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
    { alan: 'alim_sayisi', baslik: 'Alım Sayısı' },
    { alan: 'son_alim', baslik: 'Son Alım' }
  ]);
});

// Paket 11: eşdeğer geçmiş maliyetle depo kıyası (onaylı fatura + eski mal kabul; güncel teklif değildir)
function maliyetSorgusu(req) {
  const esik = esikOku(typeof req.query.esik === 'string' ? req.query.esik : undefined,
    esikOku(ayarOku('fatura_zam_esigi_' + req.user.sube_id)));
  return { subeId: resolveSubeId(req, req.query.sube_id) || req.user.sube_id, sorgu: { ...req.query, bugun: undefined, esik } };
}
router.get('/depo-maliyet-kiyasi', (req, res) => {
  const { subeId, sorgu } = maliyetSorgusu(req);
  const v = depoKiyasi(db, subeId, { ...sorgu, ...(req.query.format ? { limit: 500 } : {}) });
  if (v.hata) return res.status(400).json({ error: v.hata });
  if (!req.query.format || req.query.format === 'json') return res.json(v);
  const satirlar = [];
  for (const u of v.urunler) {
    for (const d of u.depolar) {
      satirlar.push({
        ad: u.ad, ambalaj: u.ambalaj, birim: u.birim, para_birimi: u.para_birimi, depo: d.depo, alim: d.alim,
        ortalama: d.ortalama, son_maliyet: d.son_maliyet, son_tarih: d.son_tarih,
        en_ucuz: u.depo_sayisi > 1 && d.depo === u.en_dusuk_depo ? 'Evet' : '', fark: d.en_ucuza_gore_fark
      });
    }
  }
  cikisYap(req, res, 'depo-maliyet-kiyasi', 'Depo Maliyet Kıyası (geçmiş alışlar)', satirlar, [
    { alan: 'ad', baslik: 'Ürün' },
    { alan: 'ambalaj', baslik: 'Ambalaj (barkod)' },
    { alan: 'birim', baslik: 'Birim' },
    { alan: 'para_birimi', baslik: 'Para Birimi' },
    { alan: 'depo', baslik: 'Depo' },
    { alan: 'alim', baslik: 'Alım' },
    { alan: 'ortalama', baslik: 'Ağırlıklı Ort. Maliyet' },
    { alan: 'son_maliyet', baslik: 'Son Maliyet' },
    { alan: 'son_tarih', baslik: 'Son Alış' },
    { alan: 'en_ucuz', baslik: 'En Düşük' },
    { alan: 'fark', baslik: `En Düşüğe Fark (${v.miktar} adet)` }
  ]);
});
router.get('/maliyet-degisimleri', (req, res) => {
  const { subeId, sorgu } = maliyetSorgusu(req);
  const v = donemMaliyetDegisimleri(db, subeId, sorgu);
  if (v.hata) return res.status(400).json({ error: v.hata });
  res.json(v);
});

// Paket 13: stok, satış ve kârlılık analizi (server/alisStokAnalizi.js). Ağır okuma işçisinde çalışır.
router.get('/alis-stok-analizi', (req, res) =>
  rotaYanitla(req, res, { tur: 'liste', subeId: resolveSubeId(req, req.query.sube_id) || req.user.sube_id }));
router.get('/alis-stok-analizi/urun/:ilacId', (req, res) =>
  rotaYanitla(req, res, { tur: 'urun', subeId: resolveSubeId(req, req.query.sube_id) || req.user.sube_id, ilacId: req.params.ilacId }));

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
    WHERE ${iptalsizSatis('sa')} AND sa.tarih >= datetime('now', ?)`;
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
const { CEK_NAKIT_LISTESI } = require('../hediyeCeki');
router.get('/iadeler', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const { kosul, params } = tarihFiltresi(req.query.baslangic, req.query.bitis);
  let sql = `
    SELECT i.id, i.tarih, i.satis_id, i.toplam_tutar, i.nakit_iade, COALESCE(cn.tutar, 0) AS hediye_ceki_nakit, i.odeme_tipi, i.neden,
           CASE WHEN i.satis_iptali = 1 THEN 'Satış iptali' ELSE 'İade' END AS tur,
           CASE WHEN i.stoga_alindi = 1 THEN 'Evet' ELSE 'Hayır' END AS stoga_alindi,
           u.ad_soyad AS kullanici_adi,
           GROUP_CONCAT(ik.ilac_adi || ' x' || ik.adet, ', ' ORDER BY ik.id) AS urunler
    FROM iadeler i
    LEFT JOIN kullanicilar u ON u.id = i.kullanici_id
    LEFT JOIN iade_kalemleri ik ON ik.iade_id = i.id
    LEFT JOIN (${CEK_NAKIT_LISTESI}) cn ON cn.iade_id = i.id
    WHERE 1=1 ${iadeKosulu(kosul).replace(iptalsizIade('i'), '1=1')}`;
  if (subeId) {
    sql += ' AND i.sube_id = ?';
    params.push(subeId);
  }
  sql += ' GROUP BY i.id ORDER BY i.tarih DESC';
  cikisYap(req, res, 'iade-raporu', 'İade Raporu', db.prepare(sql).all(...params), [
    { alan: 'id', baslik: 'İade No' },
    { alan: 'tur', baslik: 'Tür' },
    { alan: 'tarih', baslik: 'Tarih' },
    { alan: 'satis_id', baslik: 'Satış No' },
    { alan: 'urunler', baslik: 'Ürünler' },
    { alan: 'toplam_tutar', baslik: 'Tutar (TL)' },
    { alan: 'nakit_iade', baslik: 'Veresiyeden Nakit Verilen (TL)' },
    { alan: 'hediye_ceki_nakit', baslik: 'Hediye Çekinden Nakit Verilen (TL)' },
    { alan: 'odeme_tipi', baslik: 'Ödeme' },
    { alan: 'stoga_alindi', baslik: 'Stoğa Alındı' },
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

  cikisYap(req, res, 'parti-skt-raporu', 'Parti Bazlı SKT Raporu', rows, [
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
  const { kosul: tarihKosul, params: tarihParams } = gunAraligiKosulu('mk.tarih', req.query.baslangic, req.query.bitis);
  let kosul = tarihKosul ? ` AND ${tarihKosul}` : '';
  const params = [...tarihParams];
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
       WHERE mk.geri_alma_tarihi IS NULL ${kosul}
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
      giris_tarihi: yerelDamga(r.giris_tarihi).slice(0, 10),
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

// Gölge satış özeti (server/satisOzeti.js): ham defterle tutarlılık denetimi ve yeniden kurma. Yalnızca yönetici.
// Denetim tüm defteri bir kez toplar; dosya veritabanında ayrı iş parçacığında çalışır.
router.get('/satis-ozeti', async (req, res) => {
  if (req.user.rol !== 'admin') return res.status(403).json({ error: 'Bu işlem için yönetici yetkisi gerekli' });
  const satisOzeti = require('../satisOzeti');
  res.json({ bayrak: satisOzeti.bayrakAcik(), ...(await satisOzeti.denetleArkaPlanda(db)) });
});

// Tetikleyiciler ve tablolar hemen yeniden kurulur, geçmiş arka planda parça parça doldurulur.
// Doldurma bitene kadar raporlar ham defterden hesaplanır.
router.post('/satis-ozeti/yeniden-kur', (req, res) => {
  if (req.user.rol !== 'admin') return res.status(403).json({ error: 'Bu işlem için yönetici yetkisi gerekli' });
  const satisOzeti = require('../satisOzeti');
  satisOzeti.yenidenKur(db, { arkaPlanda: true });
  const durum = satisOzeti.durumOku(db);
  res.json({ ok: true, bekleyen: durum.kesim - durum.islenen });
});

module.exports = router;
module.exports.urunKar = urunKar;
module.exports.personelPerformansi = personelPerformansi;
