const express = require('express');
const { iptalsizSatis, iptalsizIade } = require('../satisIptali');
const { db, ayarOku } = require('../db');
const { depoKiyasi, donemMaliyetDegisimleri, esikOku } = require('../alisGecmisi');
const { rotaYanitla } = require('../alisStokAnalizi');
const { sendCsv, sendPdf } = require('../export');
const { URUN_TIPLERI, RECETE_TURLERI, KONTROLLU_TURLER } = require('../sabitler');
const { sqlSaatFarki, yerelDamga, yerelDamgaliSatir, yerelGun, sqlYerelGun, sqlDizinliYerelGunAraligi } = require('../zaman');

const router = express.Router();

// Butun raporlarda ciro ayni kuraldir: satis - iade, indirim ve puan dusulmus (server/netCiro.js)
const { ciroFisleri, iadeFisleri, ciroKalemleri, MALIYETI_EKSIK } = require('../netCiro');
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

// Ciro sorgularinin donem ve sube kosulu; parametreler satis ve iade tarafi icin iki kez verilir
function ciroDonemi(subeId, baslangic, bitis) {
  const { kosul, params } = gunAraligiKosulu('sa.tarih', baslangic, bitis);
  const satis = [kosul || '1=1', ...(subeId ? ['sa.sube_id = ?'] : [])].join(' AND ');
  const tekYan = subeId ? [...params, subeId] : params;
  return { satis, iade: satis.replace(/sa\./g, 'i.'), tekYan, params: [...tekYan, ...tekYan] };
}
const fisler = (d, sutunlar) => `(${ciroFisleri(d.satis, d.iade, sutunlar)})`;
const kalemler = (d, sutunlar) => `(${ciroKalemleri(d.satis, d.iade, sutunlar)})`;

// Maliyeti bilinmeyen satirda kar bos kalir (null); 0 yazmak "kar yok" demek olurdu
const karYaz = (n) => (n === null || n === undefined ? null : r2(n));
const EKSIK_SUTUNU = { alan: 'maliyeti_eksik', baslik: 'Maliyeti Eksik Satış' };

const r2 = (n) => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return Object.is(v, -0) ? 0 : v;
};

function csvSatirlariBicimle(rows, columns) {
  const tutarAlanlari = new Set(
    columns
      .filter((c) => c.tutar || /\(TL\)|Maliyet(?!i Eksik)|Fark \(/.test(c.baslik))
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
  const gun = (...ek) => `date(tarih, '${sqlSaatFarki()}'${ek.map((e) => `, '${e}'`).join('')})`;
  // Hafta pazartesiden pazara tarih aralığıyla adlandırılır: yıl içinde sayılan hafta numarası yılbaşı haftasını ikiye böler
  const donem = periyot === 'haftalik' ? `${gun('weekday 0', '-6 days')} || ' – ' || ${gun('weekday 0')}`
    : `strftime('${periyot === 'aylik' ? '%Y-%m' : '%Y-%m-%d'}', tarih, '${sqlSaatFarki()}')`;
  const d = ciroDonemi(subeId, req.query.baslangic, req.query.bitis);
  const rows = db.prepare(
    `SELECT ${donem} AS donem, SUM(satis) AS satis_adedi, SUM(satis_tutari) AS satis_tutari, SUM(iade_tutari) AS iade_tutari, SUM(ciro) AS toplam_ciro
     FROM ${fisler(d)} GROUP BY 1 ORDER BY 1 DESC`
  ).all(...d.params).map((r) => ({ ...r, satis_tutari: r2(r.satis_tutari), iade_tutari: r2(r.iade_tutari), toplam_ciro: r2(r.toplam_ciro) }));
  cikisYap(req, res, 'satis-raporu', 'Satış Raporu', rows, [
    { alan: 'donem', baslik: 'Dönem' },
    { alan: 'satis_adedi', baslik: 'Satış Adedi' },
    { alan: 'satis_tutari', baslik: 'Satış (TL)' },
    { alan: 'iade_tutari', baslik: 'İade (TL)' },
    { alan: 'toplam_ciro', baslik: 'Ciro (TL)' }
  ]);
});

// 12. En cok satan ilaclar
router.get('/en-cok-satan', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const limit = Math.min(500, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
  const d = ciroDonemi(subeId, req.query.baslangic, req.query.bitis);
  const rows = db.prepare(
    `SELECT ilac_adi, SUM(satilan_adet) AS satilan_adet, SUM(iade_adet) AS iade_adet, SUM(adet) AS toplam_adet, ROUND(SUM(ciro), 2) AS toplam_ciro
     FROM ${kalemler(d)} GROUP BY ilac_adi ORDER BY toplam_adet DESC, toplam_ciro DESC LIMIT ?`
  ).all(...d.params, limit);
  cikisYap(req, res, 'en-cok-satan', 'En Çok Satan İlaçlar', rows, [
    { alan: 'ilac_adi', baslik: 'İlaç' },
    { alan: 'satilan_adet', baslik: 'Satılan Adet' },
    { alan: 'iade_adet', baslik: 'İade Adedi' },
    { alan: 'toplam_adet', baslik: 'Net Adet' },
    { alan: 'toplam_ciro', baslik: 'Ciro (TL)' }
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
  const d = ciroDonemi(subeId, req.query.baslangic, req.query.bitis);
  const gun = `strftime('%Y-%m-%d', tarih, '${sqlSaatFarki()}') AS tarih`;
  // Satis ve iade tutari fisten, maliyet ve kar satirlardan gelir: iade ciroyu azaltir; stoga geri alinan urunun maliyeti geri
  // kazanilir, stoga alinamayan (hasarli/acilmis) urunun maliyeti zarar olarak kalir.
  const fisSatirlari = db.prepare(
    `SELECT ${gun}, SUM(satis_tutari) AS toplam_satis, SUM(iade_tutari) AS toplam_iade, SUM(ciro) AS ciro FROM ${fisler(d)} GROUP BY 1`
  ).all(...d.params);
  const karSatirlari = db.prepare(
    `SELECT ${gun}, SUM(maliyet) AS toplam_maliyet, SUM(kar) AS kar, ${MALIYETI_EKSIK} AS maliyeti_eksik FROM ${kalemler(d)} GROUP BY 1`
  ).all(...d.params);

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

  const gunMap = new Map();
  const gunEkle = (r) => gunMap.set(r.tarih, {
    ...(gunMap.get(r.tarih) || { toplam_satis: 0, toplam_iade: 0, ciro: 0, toplam_maliyet: 0, kar: 0, toplam_gider: 0, maliyeti_eksik: 0 }), ...r
  });
  for (const r of [...fisSatirlari, ...karSatirlari]) gunEkle(r);
  for (const g of giderSatirlari) gunEkle(g);

  const rows = Array.from(gunMap.values())
    .map((r) => ({
      ...r,
      toplam_satis: r2(r.toplam_satis),
      toplam_iade: r2(r.toplam_iade),
      ciro: r2(r.ciro),
      toplam_maliyet: karYaz(r.toplam_maliyet),
      kar: karYaz(r.kar),
      toplam_gider: r2(r.toplam_gider),
      net_kar: r.kar === null ? null : r2(r.kar - r.toplam_gider)
    }))
    .sort((a, b) => (a.tarih < b.tarih ? 1 : -1));

  cikisYap(req, res, 'kar-zarar-raporu', 'Kâr-Zarar Raporu', rows, [
    { alan: 'tarih', baslik: 'Tarih' },
    { alan: 'toplam_satis', baslik: 'Satış (TL)' },
    { alan: 'toplam_iade', baslik: 'İade (TL)' },
    { alan: 'ciro', baslik: 'Ciro (TL)' },
    { alan: 'toplam_maliyet', baslik: 'Mal Maliyeti (TL)' },
    { alan: 'kar', baslik: 'Brüt Kâr (TL)' },
    { alan: 'toplam_gider', baslik: 'İşletme Gideri (TL)' },
    { alan: 'net_kar', baslik: 'Net Kâr (TL)' },
    EKSIK_SUTUNU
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
  const d = ciroDonemi(subeId, req.query.baslangic, req.query.bitis);
  // Once satislar, sonra iadeler (id bos). Iade, satisin doktorundan duser; satisi donem disinda kalan doktor yalniz iadesiyle gorunur
  const satirlar = db
    .prepare(
      `SELECT 0 AS iade, sa.tarih, sa.id, sk.id AS kalem_id, sa.doktor_adi, sa.toplam_tutar AS ciro, sk.ilac_adi, sk.adet
       FROM satislar sa
       LEFT JOIN satis_kalemleri sk ON sk.satis_id = sa.id
       WHERE sa.doktor_adi IS NOT NULL AND trim(sa.doktor_adi) <> '' ${kosul} AND sa.sube_id = ?
       UNION ALL
       SELECT 1, tarih, NULL, NULL, doktor_adi, ciro, NULL, NULL FROM (${iadeFisleri(d.iade, 'sa.doktor_adi')}) WHERE trim(COALESCE(doktor_adi, '')) <> ''
       ORDER BY 1, 2, 3, 4`
    )
    .all(...params, subeId, ...d.tekYan);
  const gruplar = new Map();
  // Ayni doktor farkli buyuk/kucuk harf ve bosluklarla yazilmis olabilir
  const doktorGrubu = (yazilan) => {
    const ad = yazilan.replace(/\s+/g, ' ').trim();
    const anahtar = ad.toLocaleUpperCase('tr-TR');
    if (!gruplar.has(anahtar)) gruplar.set(anahtar, { doktor: ad, recete: 0, ciro: 0, son: '', ilaclar: new Map() });
    return gruplar.get(anahtar);
  };
  let sonSatisId;
  let grup;
  for (const s of satirlar) {
    if (s.iade) {
      doktorGrubu(s.doktor_adi).ciro += s.ciro;
      continue;
    }
    if (s.id !== sonSatisId) {
      grup = doktorGrubu(s.doktor_adi);
      grup.recete++;
      grup.ciro += s.ciro;
      if (s.tarih > grup.son) grup.son = s.tarih;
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
        ciro: r2(g.ciro),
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
             SUM(COALESCE(s.stok, 0) * i.satis_fiyati) AS satis_degeri,
             COUNT(DISTINCT CASE WHEN s.stok > 0 AND COALESCE(i.alis_fiyati, 0) <= 0 THEN i.id END) AS maliyeti_eksik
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
             SUM(COALESCE(s.stok, 0) * i.satis_fiyati) AS satis_degeri,
             COUNT(DISTINCT CASE WHEN s.stok > 0 AND COALESCE(i.alis_fiyati, 0) <= 0 THEN i.id END) AS maliyeti_eksik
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
    { alan: 'satis_degeri', baslik: 'Satış Değeri (TL)' },
    { alan: 'maliyeti_eksik', baslik: 'Maliyeti Eksik Ürün' }
  ]);
});

// 17. Personel satis performans raporu: iade, iadeyi alandan degil satisi yapandan duser. Ortalama sepet satis anindaki tutardir.
function personelPerformansi(subeId, baslangic, bitis) {
  const d = ciroDonemi(subeId, baslangic, bitis);
  return db.prepare(
    `WITH fis AS (
      SELECT kullanici_id, SUM(satis) AS adet, SUM(ciro) AS ciro, SUM(satis_tutari) AS satis_tutari
      FROM ${fisler(d, 'sa.kullanici_id')} GROUP BY kullanici_id
    ), kalem AS (
      SELECT kullanici_id, SUM(kar) AS kar, ${MALIYETI_EKSIK} AS maliyeti_eksik,
             COUNT(CASE WHEN satilan_adet <> 0 THEN 1 END) AS satir,
             COUNT(CASE WHEN satilan_adet <> 0 AND oneri = 1 THEN 1 END) AS oneri_adedi,
             SUM(CASE WHEN oneri = 1 THEN ciro END) AS oneri_cirosu
      FROM ${kalemler(d, 'sa.kullanici_id, sk.oneri')} GROUP BY kullanici_id
    )
    SELECT u.ad_soyad AS personel, u.rol,
           f.adet AS satis_adedi,
           ROUND(f.ciro, 2) AS toplam_ciro,
           ROUND(COALESCE(f.satis_tutari / NULLIF(f.adet, 0), 0), 2) AS ortalama_sepet,
           ROUND(k.kar, 2) AS brut_kar,
           COALESCE(k.maliyeti_eksik, 0) AS maliyeti_eksik,
           COALESCE(k.oneri_adedi, 0) AS oneri_adedi,
           ROUND(COALESCE(k.oneri_cirosu, 0), 2) AS oneri_cirosu,
           ROUND(COALESCE(1.0 * k.satir / NULLIF(f.adet, 0), 0), 2) AS sepet_kalem
    FROM fis f
    JOIN kullanicilar u ON u.id = f.kullanici_id
    LEFT JOIN kalem k ON k.kullanici_id = f.kullanici_id
    ORDER BY toplam_ciro DESC`
  ).all(...d.params, ...d.params);
}
router.get('/personel-performans', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const rows = personelPerformansi(subeId, req.query.baslangic, req.query.bitis);
  cikisYap(req, res, 'personel-performans-raporu', 'Personel Satış Performans Raporu', rows, [
    { alan: 'personel', baslik: 'Personel' },
    { alan: 'rol', baslik: 'Rol' },
    { alan: 'satis_adedi', baslik: 'Satış Adedi' },
    { alan: 'toplam_ciro', baslik: 'Ciro (TL)' },
    { alan: 'ortalama_sepet', baslik: 'Ortalama Sepet (TL)' },
    { alan: 'sepet_kalem', baslik: 'Sepet Başına Ürün' },
    { alan: 'brut_kar', baslik: 'Brüt Kâr (TL)' },
    EKSIK_SUTUNU,
    { alan: 'oneri_adedi', baslik: 'Öneriden Satılan Ürün' },
    { alan: 'oneri_cirosu', baslik: 'Öneri Cirosu (TL)' }
  ]);
});

// Urun bazinda kar: ciro, maliyet, kar, marj; zararina satilanlar en ustte
function urunKar(subeId, baslangic, bitis) {
  const d = ciroDonemi(subeId, baslangic, bitis);
  return db.prepare(
    `SELECT ilac_id, COALESCE(MAX(CASE WHEN satilan_adet <> 0 THEN ilac_adi END), MAX(ilac_adi)) AS ilac_adi,
            SUM(satilan_adet) AS satilan_adet, SUM(adet) AS adet, SUM(ciro) AS ciro, SUM(maliyet) AS maliyet, SUM(kar) AS kar,
            SUM(CASE WHEN maliyet IS NOT NULL THEN ciro END) AS maliyetli_ciro, ${MALIYETI_EKSIK} AS maliyeti_eksik,
            SUM(CASE WHEN iade_adet <> 0 THEN -ciro ELSE 0 END) AS iade,
            SUM(CASE WHEN satilan_adet <> 0 AND kar < -0.005 THEN satilan_adet ELSE 0 END) AS zararina_adet
     FROM ${kalemler(d)} GROUP BY ilac_id`
  ).all(...d.params)
    .map(({ satilan_adet, maliyetli_ciro, ...r }) => {
      const kar = karYaz(r.kar);
      const marj = maliyetli_ciro > 0.005 ? Math.round((1000 * r.kar) / maliyetli_ciro) / 10 : null;
      // Adet satılan eksi iade edilendir; iade satıştan fazlaysa sıfırda kalır (para tutarları eksiye iner)
      return { ...r, adet: Math.max(0, r.adet), ciro: r2(r.ciro), maliyet: karYaz(r.maliyet), kar, marj, iade: r2(r.iade),
        durum: !satilan_adet ? 'Yalnız iade' : kar < -0.005 ? 'ZARAR' : r.maliyeti_eksik ? 'Maliyeti eksik'
          : r.zararina_adet > 0 ? 'Kısmen zarar' : marj !== null && marj < 10 ? 'Düşük marj' : '' };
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
    { alan: 'durum', baslik: 'Durum' },
    EKSIK_SUTUNU
  ]);
});

// Depo bazinda kar: her satis satiri, satis tarihinden onceki en son mal kabul kaydinin deposuna baglanir;
// satis oncesi mal kabulu yoksa "Depo bilinmiyor (mal kabulü yok)" altinda toplanir.
router.get('/depo-kar', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const d = ciroDonemi(subeId, req.query.baslangic, req.query.bitis);
  // Iade, satildigi depodan duser: depo iade satirinda da satisin gunune gore bulunur. Satilan adet satis adedi kalir.
  const depoAdi = `(SELECT t.firma_adi
              FROM mal_kabul_kalemleri mkk
              JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id
              JOIN tedarikciler t ON t.id = mk.tedarikci_id
             WHERE mkk.ilac_id = sk.ilac_id
               AND mk.geri_alma_tarihi IS NULL
               AND mk.tarih <= sa.tarih
               ${subeId ? 'AND mk.sube_id = sa.sube_id' : ''}
             ORDER BY mk.tarih DESC, mkk.id DESC
             LIMIT 1) AS depo_adi`;
  const rows = db.prepare(
    `SELECT COALESCE(depo_adi, 'Depo bilinmiyor (mal kabulü yok)') AS depo, COUNT(DISTINCT ilac_id) AS urun_sayisi, SUM(satilan_adet) AS satilan_adet,
            SUM(ciro) AS ciro, SUM(maliyet) AS maliyet, SUM(kar) AS kar, SUM(CASE WHEN maliyet IS NOT NULL THEN ciro END) AS maliyetli_ciro,
            ${MALIYETI_EKSIK} AS maliyeti_eksik
     FROM ${kalemler(d, depoAdi)} GROUP BY 1`
  ).all(...d.params)
    .map(({ maliyetli_ciro, ...x }) => ({
      ...x,
      ciro: r2(x.ciro),
      maliyet: karYaz(x.maliyet),
      kar: karYaz(x.kar),
      marj: maliyetli_ciro > 0 ? Math.round((x.kar / maliyetli_ciro) * 1000) / 10 : null
    }))
    .sort((a, b) => b.kar - a.kar);
  cikisYap(req, res, 'depo-kar-raporu', 'Depo Bazında Kâr Raporu (satış öncesi son mal kabule göre)', rows, [
    { alan: 'depo', baslik: 'Depo' },
    { alan: 'urun_sayisi', baslik: 'Ürün' },
    { alan: 'satilan_adet', baslik: 'Satılan Adet' },
    { alan: 'ciro', baslik: 'Ciro (TL)' },
    { alan: 'maliyet', baslik: 'Maliyet (TL)' },
    { alan: 'kar', baslik: 'Kâr (TL)' },
    { alan: 'marj', baslik: 'Marj %' },
    EKSIK_SUTUNU
  ]);
});

// 18. Urun tipi bazinda satis (ilac / dermokozmetik / takviye / medikal)
router.get('/urun-tipi', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const d = ciroDonemi(subeId, req.query.baslangic, req.query.bitis);
  // Adet satilan eksi donendir, sifirin altina inmez (urun-kar ile ayni kural)
  const rows = db.prepare(
    `SELECT COALESCE(il.urun_tipi, 'ilac') AS urun_tipi, MAX(0, SUM(x.adet)) AS toplam_adet, SUM(x.ciro) AS toplam_ciro,
            SUM(x.kar) AS brut_kar, ${MALIYETI_EKSIK} AS maliyeti_eksik
     FROM ${kalemler(d)} x JOIN ilaclar il ON il.id = x.ilac_id GROUP BY 1 ORDER BY toplam_ciro DESC`
  ).all(...d.params);
  const toplamCiro = rows.reduce((t, r) => t + r.toplam_ciro, 0);
  const sonuc = rows.map((r) => ({
    ...r,
    toplam_ciro: r2(r.toplam_ciro),
    brut_kar: karYaz(r.brut_kar),
    urun_tipi_adi: URUN_TIPLERI[r.urun_tipi] || r.urun_tipi,
    ciro_payi: toplamCiro > 0.005 ? Math.round((r.toplam_ciro / toplamCiro) * 1000) / 10 : 0
  }));

  cikisYap(req, res, 'urun-tipi-raporu', 'Ürün Tipi Bazında Satış', sonuc, [
    { alan: 'urun_tipi_adi', baslik: 'Ürün Tipi' },
    { alan: 'toplam_adet', baslik: 'Satılan Adet' },
    { alan: 'toplam_ciro', baslik: 'Ciro (TL)' },
    { alan: 'ciro_payi', baslik: 'Ciro Payı (%)' },
    { alan: 'brut_kar', baslik: 'Brüt Kâr (TL)' },
    EKSIK_SUTUNU
  ]);
});

// Kampanya performansi: hangi kampanya kac kalemde kullanildi, ne kadar indirim verildi
router.get('/kampanya-performansi', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const d = ciroDonemi(subeId, req.query.baslangic, req.query.bitis);
  // Verilen indirim satis anindaki indirimdir; ciro ve kar iadeler dusulmus tutardir
  const rows = db.prepare(
    `SELECT kampanya_adi, COUNT(DISTINCT CASE WHEN satilan_adet <> 0 THEN satis_id END) AS satis_adedi, SUM(satilan_adet) AS toplam_adet,
            SUM(CASE WHEN satilan_adet <> 0 THEN kalem_indirimi ELSE 0 END) AS toplam_indirim,
            ROUND(SUM(ciro), 2) AS net_ciro, ROUND(SUM(kar), 2) AS brut_kar, ${MALIYETI_EKSIK} AS maliyeti_eksik
     FROM ${kalemler(d, 'sk.kampanya_adi, sk.kalem_indirimi')} WHERE kampanya_adi IS NOT NULL
     GROUP BY kampanya_adi ORDER BY toplam_indirim DESC`
  ).all(...d.params);
  cikisYap(req, res, 'kampanya-performansi', 'Kampanya Performansı', rows, [
    { alan: 'kampanya_adi', baslik: 'Kampanya' },
    { alan: 'satis_adedi', baslik: 'Satış Adedi' },
    { alan: 'toplam_adet', baslik: 'Satılan Adet' },
    { alan: 'toplam_indirim', baslik: 'Verilen İndirim (TL)' },
    { alan: 'net_ciro', baslik: 'Ciro (TL)' },
    { alan: 'brut_kar', baslik: 'Brüt Kâr (TL)' },
    EKSIK_SUTUNU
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
  const d = ciroDonemi(subeId, baslangic, req.query.bitis);
  const sayfali = sayfaIstendi(req.query) && (!req.query.format || req.query.format === 'json');
  const satirlar = db.prepare(
    `SELECT x.ilac_id, il.ad, il.barkod, SUM(x.adet) AS adet, SUM(x.ciro) AS ciro, SUM(x.kar) AS brut_kar, ${MALIYETI_EKSIK} AS maliyeti_eksik
     FROM ${kalemler(d)} x JOIN ilaclar il ON il.id = x.ilac_id GROUP BY x.ilac_id ORDER BY ciro DESC, x.ilac_id`
  ).all(...d.params);
  // Paylar satisi iadesinden cok olan urunlerin cirosuna bolunur; eksi kalan urun (yalniz iade) paya katilmaz
  const toplam = satirlar.reduce((t, r) => t + Math.max(0, r.ciro), 0);
  const q = sayfali ? aramaMetni(req.query) : '';
  let kumulatif = 0;
  const rows = satirlar.flatMap(({ barkod, ...r }) => {
    const pay = toplam ? (Math.max(0, r.ciro) / toplam) * 100 : 0;
    // Sinif, urunun kumulatife eklenmeden onceki konumuna gore verilir:
    // tek basina %80'i asan ilk urun de A olur
    const sinif = kumulatif < 80 ? 'A' : kumulatif < 95 ? 'B' : 'C';
    kumulatif += pay;
    if (q && !r.ad.toLocaleLowerCase('tr-TR').includes(q) && !barkod?.toLocaleLowerCase('tr-TR').includes(q)) return [];
    return [{
      ...r,
      ciro: r2(r.ciro),
      brut_kar: karYaz(r.brut_kar),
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
    { alan: 'brut_kar', baslik: 'Brüt Kâr (TL)' },
    EKSIK_SUTUNU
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
  const kosul = `sa.tarih >= datetime('now', ?)${subeId ? ' AND sa.sube_id = ?' : ''}`;
  const params = [`-${gun} days`, ...(subeId ? [subeId] : [])];
  const satirlar = db.prepare(
    `SELECT CAST(strftime('%w', tarih, ?) AS INTEGER) AS haftagunu, CAST(strftime('%H', tarih, ?) AS INTEGER) AS saat,
            SUM(satis) AS adet, SUM(ciro) AS ciro
     FROM (${ciroFisleri(kosul, kosul.replace(/sa\./g, 'i.'))}) GROUP BY haftagunu, saat`
  ).all(fark, fark, ...params, ...params);
  // Pazartesi ilk satir: SQLite %w pazar=0 verir
  const matris = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ adet: 0, ciro: 0 })));
  let enYogun = null;
  for (const r of satirlar) {
    const satir = (r.haftagunu + 6) % 7;
    matris[satir][r.saat] = { adet: r.adet, ciro: r2(r.ciro) };
    if (r.adet > (enYogun ? enYogun.adet : 0)) enYogun = { gun: satir, saat: r.saat, adet: r.adet };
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
