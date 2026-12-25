'use strict';

// Stok, kârlılık ve satın alma önerisi (Fatura paketi 13).
// Alış: onaylı alış faturaları ve faturaya bağlanmamış eski mal kabuller (alisGecmisi.js, Paket 11).
// Satış: satis_kalemleri. Satılan ürün maliyeti yalnız satılan adetten hesaplanır. Önce satışın düştüğü partinin
// mal kabul maliyeti (MF dahil birim maliyet), parti maliyeti yoksa satış anında kaydedilen alış fiyatı kullanılır.
// İkisi de yoksa maliyet bilinmez. Sıfır kabul edilmez ve kâr kesin sayılmaz. Alınan stok gider ya da satılan
// ürün maliyeti sayılmaz. Kalan stok partilerin mal kabul maliyetiyle değerlenir.
// Satış hızı gölge satış özetinden (satisOzeti.js, Paket 15) okunur. Özet hazır değilse ham defterden okunur.
// Öneriler bilgi amaçlıdır. Sipariş oluşturmaz, tedarikçiye bir şey göndermez.
const { iptalsizSatis, iptalsizIade } = require('./satisIptali');
const { alisSatirlari, fiyatGecmisi, GECMIS_UYARISI } = require('./alisGecmisi');
const { birim } = require('./faturaMaliyet');
const satisOzeti = require('./satisOzeti');
const { netCiro } = require('./netCiro');
const { sktRiski } = require('./stokAnalizi');
const { yerelGun, gecerliGun, sqlYerelGun, yerelGunUtcBaslangic, yerelGunUtcBitis } = require('./zaman');

const DONEMLER = [30, 90, 180, 365];
const VARSAYILAN_DONEM = 90;
const HEDEF_GUNLER = [7, 14, 30, 60, 90];
const VARSAYILAN_HEDEF = 30;
const VARSAYILAN_TEMIN = 7;
// Sipariş miktarı önermek için son 90 günde en az bu kadar net satış gerekir.
const EN_AZ_SATIS = 3;
// Teslim süresi geçmiş siparişlerden ancak bu kadar örnek varsa hesaplanır.
const EN_AZ_TESLIM_ORNEGI = 3;
const FAZLA_STOK_GUN = 180;
const UZUN_SATISSIZ_GUN = 90;
const SKT_YAKIN_GUN = 90;
const SKT_UFUK = 180;
const MARJ_DUSUS_PUANI = 5;
const KAMPANYA_PAYI = 50;
const PARCA = 400;
const LISTE_VARSAYILAN = 100;
const LISTE_EN_COK = 1000;
const NOT_EN_COK = 50;
const KAYNAK_EN_COK = 50;
const ONERI_UYARISI = 'Öneriler sipariş oluşturmaz ve tedarikçiye gönderilmez; sipariş yalnızca sizin onayınızla açılır.';

const ETIKETLER = {
  cok_alinip_az_satilan: 'Çok alınıp az satılan',
  uzun_suredir_satilmayan: 'Uzun süredir satılmayan',
  fazla_stok: 'Gereğinden fazla stok',
  yetersiz_stok: 'Satış hızına göre yetersiz stok',
  zararina_satilan: 'Zararına satılan',
  marji_dusen: 'Kâr marjı düşen',
  skt_yaklasan: 'Son kullanma tarihi yaklaşan',
  skt_satilamaz: 'Son kullanma tarihine kadar satılması zor'
};

const kurusa = (n) => Math.round((Number(n) || 0) * 100);
const tl = (k) => k / 100;
const y2 = (n) => Math.round(n * 100) / 100;
const sayiMetni = (n) => Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
const paraMetni = (n) => `${Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
const yuzdeMetni = (n) => '%' + Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 1 });

function gunEkle(gun, n) {
  const t = new Date(gun + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
const gunFarki = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);

function secenekOku(deger, izinli, varsayilan) {
  if (deger === undefined || deger === null || deger === '') return varsayilan;
  const n = Number(deger);
  return izinli.includes(n) ? n : null;
}

function tamSayiOku(deger, varsayilan, enAz, enCok) {
  if (deger === undefined || deger === null || deger === '') return varsayilan;
  const n = Number(deger);
  return Number.isInteger(n) && n >= enAz && n <= enCok ? n : null;
}

function parcala(liste) {
  if (!liste) return [null];
  const parcalar = [];
  for (let i = 0; i < liste.length; i += PARCA) parcalar.push(liste.slice(i, i + PARCA));
  return parcalar.length ? parcalar : [[]];
}

const ilacKosulu = (alan, parca) => (parca ? ` AND ${alan} IN (${parca.map(() => '?').join(',')})` : '');

// Partinin mal kabul maliyeti: partiye bağlı kabul satırlarının MF dahil ağırlıklı birim maliyeti.
const PARTI_MALIYETI = `SELECT parti_id, SUM(birim_maliyet * (adet + mf)) / SUM(adet + mf) AS maliyet, COUNT(*) AS kabul
  FROM mal_kabul_kalemleri WHERE mal_kabul_id IN (SELECT id FROM mal_kabulleri WHERE geri_alma_tarihi IS NULL) AND parti_id IS NOT NULL AND birim_maliyet > 0 AND adet + mf > 0 GROUP BY parti_id`;

// Pencereler: [ad, ilk gün, son gün] (ikisi de dahil, yerel gün).
function pencereler(bugun) {
  const gy = gunEkle(bugun, -365);
  return [
    ['son_7', gunEkle(bugun, -6), bugun],
    ['son_30', gunEkle(bugun, -29), bugun],
    ['onceki_30', gunEkle(bugun, -59), gunEkle(bugun, -30)],
    ['son_90', gunEkle(bugun, -89), bugun],
    ['gecen_yil_onceki_30', gunEkle(gy, -29), gy],
    ['gecen_yil_sonraki_30', gunEkle(gy, 1), gunEkle(gy, 30)]
  ];
}

// Pencerelerdeki net satış adedi (stoğa alınan müşteri iadeleri düşülür).
function satisHizlari(b, subeId, bugun, ilaclar) {
  const p = pencereler(bugun);
  const yakinBas = gunEkle(bugun, -89);
  const gyBas = p[4][1];
  const gyBit = p[5][2];
  const toplamlar = (gunAlani, adetAlani) => p.map(([ad]) => `SUM(CASE WHEN ${gunAlani} BETWEEN ? AND ? THEN ${adetAlani} ELSE 0 END) AS ${ad}`).join(', ');
  const pencereParam = p.flatMap(([, bas, bit]) => [bas, bit]);
  const golge = satisOzeti.okunabilir(b, subeId);
  const sonuc = new Map();
  const ekle = (r, isaret) => {
    const v = sonuc.get(r.ilac_id) || Object.fromEntries(p.map(([ad]) => [ad, 0]));
    for (const [ad] of p) v[ad] += isaret * (r[ad] || 0);
    sonuc.set(r.ilac_id, v);
  };
  for (const parca of parcala(ilaclar)) {
    const satirlar = golge
      ? b.prepare(`SELECT ilac_id, ${toplamlar('gun', 'adet')} FROM satis_ozet_urun
          WHERE sube_id = ? AND kalem_sayisi <> 0 AND (gun BETWEEN ? AND ? OR gun BETWEEN ? AND ?)${ilacKosulu('ilac_id', parca)}
          GROUP BY ilac_id`).all(...pencereParam, subeId, yakinBas, bugun, gyBas, gyBit, ...(parca || []))
      : b.prepare(`SELECT sk.ilac_id, ${toplamlar(sqlYerelGun('sa.tarih'), 'sk.adet')}
          FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id
          WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND ((sa.tarih >= ? AND sa.tarih < ?) OR (sa.tarih >= ? AND sa.tarih < ?))${ilacKosulu('sk.ilac_id', parca)}
          GROUP BY sk.ilac_id`).all(...pencereParam, subeId, yerelGunUtcBaslangic(yakinBas), yerelGunUtcBitis(bugun),
        yerelGunUtcBaslangic(gyBas), yerelGunUtcBitis(gyBit), ...(parca || []));
    for (const r of satirlar) ekle(r, 1);
    const iadeler = b.prepare(`SELECT ik.ilac_id, ${toplamlar(sqlYerelGun('ia.tarih'), 'ik.adet')}
        FROM iadeler ia JOIN iade_kalemleri ik ON ik.iade_id = ia.id
        WHERE ${iptalsizIade('ia')} AND ia.sube_id = ? AND ia.stoga_alindi = 1 AND ((ia.tarih >= ? AND ia.tarih < ?) OR (ia.tarih >= ? AND ia.tarih < ?))${ilacKosulu('ik.ilac_id', parca)}
        GROUP BY ik.ilac_id`).all(...pencereParam, subeId, yerelGunUtcBaslangic(yakinBas), yerelGunUtcBitis(bugun),
      yerelGunUtcBaslangic(gyBas), yerelGunUtcBitis(gyBit), ...(parca || []));
    for (const r of iadeler) ekle(r, -1);
  }
  for (const v of sonuc.values()) for (const ad of Object.keys(v)) v[ad] = Math.max(0, v[ad]);
  return { hizlar: sonuc, kaynak: golge ? 'satis_ozeti' : 'satis_defteri' };
}

function sonSatislar(b, subeId, ilaclar) {
  const golge = satisOzeti.okunabilir(b, subeId);
  const m = new Map();
  for (const parca of parcala(ilaclar)) {
    const satirlar = golge
      ? b.prepare(`SELECT ilac_id, MAX(gun) AS gun FROM satis_ozet_urun WHERE sube_id = ? AND kalem_sayisi <> 0${ilacKosulu('ilac_id', parca)} GROUP BY ilac_id`)
        .all(subeId, ...(parca || []))
      : b.prepare(`SELECT sk.ilac_id, MAX(${sqlYerelGun('sa.tarih')}) AS gun FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id
          WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ?${ilacKosulu('sk.ilac_id', parca)} GROUP BY sk.ilac_id`).all(subeId, ...(parca || []));
    for (const r of satirlar) if (r.gun) m.set(r.ilac_id, r.gun);
  }
  return m;
}

// Dönem (1: seçilen dönem, 0: ondan önceki eşit dönem) bazında gelir ve satılan ürün maliyeti.
function karlilikVerisi(b, subeId, bugun, gun, ilaclar) {
  const bas = yerelGunUtcBaslangic(gunEkle(bugun, -(2 * gun - 1)));
  const orta = yerelGunUtcBaslangic(gunEkle(bugun, -(gun - 1)));
  const bit = yerelGunUtcBitis(bugun);
  const m = new Map();
  const al = (ilac, donem) => {
    const anahtar = ilac + ':' + donem;
    if (!m.has(anahtar)) {
      m.set(anahtar, {
        adet: 0, ciro: 0, parti_adet: 0, parti_maliyet: 0, kayit_adet: 0, kayit_maliyet: 0, kampanyali_adet: 0,
        iade_adet: 0, iade_tutar: 0, iade_maliyet: 0, iade_bilinmeyen: 0, stoksuz_iade_adet: 0
      });
    }
    return m.get(anahtar);
  };
  for (const parca of parcala(ilaclar)) {
    const satirlar = b.prepare(`
      WITH kal AS (
        SELECT sk.id, sk.ilac_id, sk.adet, ${netCiro()} AS ciro, sk.alis_fiyati, sk.kampanya_id,
               CASE WHEN sa.tarih >= ? THEN 1 ELSE 0 END AS donem
        FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id
        WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND sa.tarih >= ? AND sa.tarih < ?${ilacKosulu('sk.ilac_id', parca)}
      ), pm AS (${PARTI_MALIYETI}),
      kp AS (
        SELECT skp.satis_kalem_id, SUM(skp.adet) AS adet, SUM(skp.adet * pm.maliyet) AS maliyet
        FROM satis_kalemi_partileri skp JOIN pm ON pm.parti_id = skp.parti_id
        WHERE skp.satis_kalem_id IN (SELECT id FROM kal) AND skp.adet > 0 GROUP BY skp.satis_kalem_id
      ), birlesik AS (
        SELECT kal.*, MIN(COALESCE(kp.adet, 0), kal.adet) AS parti_adet,
               CASE WHEN kp.adet > 0 THEN kp.maliyet * MIN(1.0, kal.adet * 1.0 / kp.adet) ELSE 0 END AS parti_maliyet
        FROM kal LEFT JOIN kp ON kp.satis_kalem_id = kal.id
      )
      SELECT ilac_id, donem, SUM(adet) AS adet, SUM(ciro) AS ciro, SUM(parti_adet) AS parti_adet, SUM(parti_maliyet) AS parti_maliyet,
             SUM(CASE WHEN alis_fiyati > 0 THEN adet - parti_adet ELSE 0 END) AS kayit_adet,
             SUM(CASE WHEN alis_fiyati > 0 THEN (adet - parti_adet) * alis_fiyati ELSE 0 END) AS kayit_maliyet,
             SUM(CASE WHEN kampanya_id IS NOT NULL THEN adet ELSE 0 END) AS kampanyali_adet
      FROM birlesik GROUP BY ilac_id, donem`).all(orta, subeId, bas, bit, ...(parca || []));
    for (const r of satirlar) Object.assign(al(r.ilac_id, r.donem), {
      adet: r.adet || 0, ciro: r.ciro || 0, parti_adet: r.parti_adet || 0, parti_maliyet: r.parti_maliyet || 0,
      kayit_adet: r.kayit_adet || 0, kayit_maliyet: r.kayit_maliyet || 0, kampanyali_adet: r.kampanyali_adet || 0
    });
    // Müşteri iadesi: gelir her durumda düşer; stoğa alınan iadede adet ve maliyet de geri döner.
    const iadeler = b.prepare(`
      SELECT ik.ilac_id, CASE WHEN ia.tarih >= ? THEN 1 ELSE 0 END AS donem, SUM(ik.tutar) AS tutar,
             SUM(CASE WHEN ia.stoga_alindi = 1 THEN ik.adet ELSE 0 END) AS adet,
             SUM(CASE WHEN ia.stoga_alindi = 1 THEN 0 ELSE ik.adet END) AS stoksuz_adet,
             SUM(CASE WHEN ia.stoga_alindi = 1 AND COALESCE(NULLIF(ik.alis_fiyati, 0), NULLIF(sk.alis_fiyati, 0)) IS NOT NULL
                 THEN ik.adet * COALESCE(NULLIF(ik.alis_fiyati, 0), sk.alis_fiyati) ELSE 0 END) AS maliyet,
             SUM(CASE WHEN ia.stoga_alindi = 1 AND COALESCE(NULLIF(ik.alis_fiyati, 0), NULLIF(sk.alis_fiyati, 0)) IS NULL
                 THEN ik.adet ELSE 0 END) AS bilinmeyen
      FROM iadeler ia JOIN iade_kalemleri ik ON ik.iade_id = ia.id LEFT JOIN satis_kalemleri sk ON sk.id = ik.satis_kalem_id
      WHERE ${iptalsizIade('ia')} AND ia.sube_id = ? AND ia.tarih >= ? AND ia.tarih < ?${ilacKosulu('ik.ilac_id', parca)}
      GROUP BY ik.ilac_id, donem`).all(orta, subeId, bas, bit, ...(parca || []));
    for (const r of iadeler) Object.assign(al(r.ilac_id, r.donem), {
      iade_adet: r.adet || 0, iade_tutar: r.tutar || 0, iade_maliyet: r.maliyet || 0, iade_bilinmeyen: r.bilinmeyen || 0,
      stoksuz_iade_adet: r.stoksuz_adet || 0
    });
  }
  const oku = (ilac, donem) => m.get(ilac + ':' + donem) || null;
  oku.idler = () => new Set([...m.keys()].map((k) => Number(k.split(':')[0])));
  return oku;
}

// Ham dönem verisinden kârlılık. Maliyeti bilinmeyen satılan adet varsa kâr ve marj kesin değildir (null).
function karlilikHesapla(v) {
  if (!v || (!v.adet && !v.iade_adet)) {
    return { satilan_adet: 0, net_satilan_adet: 0, gelir: null, satilan_urun_maliyeti: null, brut_kar: null, brut_kar_marji: null, kesin: false, neden: 'satis_yok' };
  }
  const bilinmeyen = Math.max(0, v.adet - v.parti_adet - v.kayit_adet) + v.iade_bilinmeyen;
  const gelirK = kurusa(v.ciro) - kurusa(v.iade_tutar);
  const maliyetK = kurusa(v.parti_maliyet) + kurusa(v.kayit_maliyet) - kurusa(v.iade_maliyet);
  const kesin = bilinmeyen === 0;
  const karK = gelirK - maliyetK;
  return {
    satilan_adet: v.adet,
    musteri_iadesi_adet: v.iade_adet + v.stoksuz_iade_adet,
    stoga_donmeyen_iade_adet: v.stoksuz_iade_adet,
    net_satilan_adet: Math.max(0, v.adet - v.iade_adet),
    gelir: tl(gelirK),
    maliyet_kaynagi: { parti_adet: v.parti_adet, satis_kaydi_adet: v.kayit_adet, bilinmeyen_adet: bilinmeyen },
    satilan_urun_maliyeti: kesin ? tl(maliyetK) : null,
    bilinen_maliyet: tl(maliyetK),
    brut_kar: kesin ? tl(karK) : null,
    brut_kar_marji: kesin && gelirK > 0 ? y2((karK / gelirK) * 100) : null,
    kampanyali_pay: v.adet > 0 ? y2((v.kampanyali_adet / v.adet) * 100) : null,
    kesin,
    neden: kesin ? null : 'satis_maliyeti_eksik'
  };
}

// Dönemdeki gerçekleşmiş alışlar. Para birimi ve vergi bazı karışmaz. Ortalama, KDV hariç fatura satırlarından,
// yoksa eski mal kabullerden (vergi bazı bilinmiyor) hesaplanır.
function alislar(b, subeId, bas, bit, ilaclar) {
  const { satirlar, kapsam_disi } = alisSatirlari(b, subeId, { ilacIdler: ilaclar, bas, bit, vergi: 'haric' });
  const m = new Map();
  for (const s of satirlar) {
    let a = m.get(s.ilac_id);
    if (!a) {
      a = { alim: 0, ucretli: 0, mf: 0, gelen: 0, try: { kdv_haric: { tutar: 0n, gelen: 0n }, eski_kayit: { tutar: 0n, gelen: 0n } }, dovizli: 0, satirlar: [] };
      m.set(s.ilac_id, a);
    }
    a.alim += 1;
    a.ucretli += s.adet;
    a.mf += s.mf;
    a.gelen += s.adet + s.mf;
    if (s.para_birimi === 'TRY') {
      a.try[s.vergi_bazi].tutar += s.tutar;
      a.try[s.vergi_bazi].gelen += s.gelen;
    } else a.dovizli += 1;
    a.satirlar.push(s);
  }
  return { alislar: m, kapsam_disi };
}

function alisOzeti(a) {
  if (!a) return { alim: 0, ucretli_adet: 0, mf_adet: 0, gelen_adet: 0, ortalama_maliyet: null, ortalama_vergi_bazi: null, neden: 'donemde_alis_yok' };
  const taban = a.try.kdv_haric.gelen > 0n ? ['kdv_haric', a.try.kdv_haric] : a.try.eski_kayit.gelen > 0n ? ['eski_kayit', a.try.eski_kayit] : null;
  const ortalama = taban ? birim(taban[1].tutar, taban[1].gelen) : null;
  return {
    alim: a.alim,
    ucretli_adet: a.ucretli,
    mf_adet: a.mf,
    gelen_adet: a.gelen,
    ortalama_maliyet: ortalama === null ? null : y2(ortalama),
    ortalama_vergi_bazi: taban ? taban[0] : null,
    dovizli_alim: a.dovizli,
    neden: taban ? null : 'try_alis_yok'
  };
}

// Tedarikçiye iade: depo iadeleri stoktan çıkan adettir. Onaylı iade faturaları belge olarak ayrıca sayılır,
// aynı iade iki kez toplanmasın diye miktara eklenmez.
function depoIadeleri(b, subeId, bas, bit, ilaclar) {
  const m = new Map();
  const al = (id) => {
    if (!m.has(id)) m.set(id, { adet: 0, bilinen_maliyet: 0, bilinmeyen_adet: 0, iade_faturasi_adet: 0 });
    return m.get(id);
  };
  for (const parca of parcala(ilaclar)) {
    for (const r of b.prepare(`SELECT k.ilac_id, SUM(k.adet) AS adet,
          SUM(CASE WHEN k.birim_maliyet > 0 THEN k.adet * k.birim_maliyet ELSE 0 END) AS maliyet,
          SUM(CASE WHEN k.birim_maliyet > 0 THEN 0 ELSE k.adet END) AS bilinmeyen
        FROM depo_iadeleri d JOIN depo_iade_kalemleri k ON k.iade_id = d.id
        WHERE d.sube_id = ? AND d.geri_alma_tarihi IS NULL AND d.tarih >= ? AND d.tarih < ?${ilacKosulu('k.ilac_id', parca)} GROUP BY k.ilac_id`)
      .all(subeId, yerelGunUtcBaslangic(bas), yerelGunUtcBitis(bit), ...(parca || []))) {
      Object.assign(al(r.ilac_id), { adet: r.adet || 0, bilinen_maliyet: y2(r.maliyet || 0), bilinmeyen_adet: r.bilinmeyen || 0 });
    }
    for (const r of b.prepare(`SELECT k.ilac_id, SUM(k.miktar) AS adet FROM faturalar f JOIN fatura_kalemleri k ON k.fatura_id = f.id
        WHERE f.sube_id = ? AND f.durum = 'onaylandi' AND f.iptal_tarihi IS NULL AND COALESCE(NULLIF(f.belge_turu, ''), f.belge_tipi) = 'iade'
          AND k.ilac_id IS NOT NULL AND f.tarih BETWEEN ? AND ?${ilacKosulu('k.ilac_id', parca)} GROUP BY k.ilac_id`)
      .all(subeId, bas, bit, ...(parca || []))) {
      al(r.ilac_id).iade_faturasi_adet = r.adet || 0;
    }
  }
  return m;
}

// Kalan stok ve partiler. Parti maliyeti mal kabulden gelir; açılış partisi ya da bağsız parti maliyetsiz kalır.
function partiler(b, subeId, ilaclar) {
  const m = new Map();
  for (const parca of parcala(ilaclar)) {
    for (const p of b.prepare(`SELECT p.id, p.ilac_id, p.parti_no, p.skt, p.miktar, p.kaynak, pm.maliyet, pm.kabul
        FROM ilac_partileri p LEFT JOIN (${PARTI_MALIYETI}) pm ON pm.parti_id = p.id
        WHERE p.sube_id = ? AND p.miktar > 0${ilacKosulu('p.ilac_id', parca)}
        ORDER BY p.ilac_id, (p.skt IS NULL), p.skt, p.id`).all(subeId, ...(parca || []))) {
      if (!m.has(p.ilac_id)) m.set(p.ilac_id, []);
      m.get(p.ilac_id).push(p);
    }
  }
  return m;
}

function stokOzeti(stok, liste) {
  let partiAdet = 0;
  let bilinenAdet = 0;
  let bilinenK = 0;
  for (const p of liste) {
    partiAdet += p.miktar;
    if (p.maliyet > 0) {
      bilinenAdet += p.miktar;
      bilinenK += Math.round(p.miktar * p.maliyet * 100);
    }
  }
  const kalan = Math.max(0, stok);
  const degerlenen = Math.min(bilinenAdet, kalan);
  // Parti toplamı stoktan fazlaysa değerlenen adet stokla sınırlanır, tutar orantılanır.
  const maliyetK = bilinenAdet > 0 ? Math.round((bilinenK * degerlenen) / bilinenAdet) : 0;
  const bilinmeyen = kalan - degerlenen;
  return {
    kalan: stok,
    parti_toplami: partiAdet,
    parti_stok_farki: stok - partiAdet,
    maliyeti_bilinen_adet: degerlenen,
    maliyeti_bilinmeyen_adet: bilinmeyen,
    stok_maliyeti: kalan === 0 ? 0 : bilinmeyen === 0 ? tl(maliyetK) : null,
    bilinen_stok_maliyeti: tl(maliyetK),
    neden: kalan > 0 && bilinmeyen > 0 ? 'parti_maliyeti_eksik' : null
  };
}

// Son mal kabulün deposu ve vadesi.
function sonDepolar(b, subeId) {
  return new Map(b.prepare(`WITH son AS (
      SELECT mkk.ilac_id, MAX(mk.id) AS mal_kabul_id FROM mal_kabulleri mk JOIN mal_kabul_kalemleri mkk ON mkk.mal_kabul_id = mk.id
      WHERE mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL AND mk.tedarikci_id IS NOT NULL GROUP BY mkk.ilac_id)
    SELECT son.ilac_id, t.id AS tedarikci_id, t.firma_adi, t.vade_gun FROM son
    JOIN mal_kabulleri mk ON mk.id = son.mal_kabul_id JOIN tedarikciler t ON t.id = mk.tedarikci_id`).all(subeId)
    .map((r) => [r.ilac_id, { tedarikci_id: r.tedarikci_id, ad: r.firma_adi, vade_gun: r.vade_gun ?? null }]));
}

// Tedarikçi bazında son 180 günde siparişten mal kabule geçen günlerin ortancası.
function teslimSureleri(b, subeId, bugun) {
  const m = new Map();
  for (const r of b.prepare(`SELECT mk.tedarikci_id, julianday(mk.tarih) - julianday(s.olusturma_tarihi) AS gun
      FROM mal_kabulleri mk JOIN siparisler s ON s.id = mk.siparis_id
      WHERE mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL AND mk.tedarikci_id IS NOT NULL AND mk.tarih >= ?`).all(subeId, yerelGunUtcBaslangic(gunEkle(bugun, -179)))) {
    if (!(r.gun >= 0)) continue;
    if (!m.has(r.tedarikci_id)) m.set(r.tedarikci_id, []);
    m.get(r.tedarikci_id).push(r.gun);
  }
  const sonuc = new Map();
  for (const [id, liste] of m) {
    if (liste.length < EN_AZ_TESLIM_ORNEGI) continue;
    liste.sort((a, c) => a - c);
    sonuc.set(id, { gun: Math.max(1, Math.ceil(liste[Math.floor(liste.length / 2)])), ornek: liste.length });
  }
  return sonuc;
}

// Açık siparişlerde henüz teslim alınmamış adet.
function yoldakiler(b, subeId) {
  return new Map(b.prepare(`SELECT k.ilac_id, SUM(MAX(0, k.istenen_adet - k.teslim_alinan)) AS adet
      FROM siparis_kalemleri k JOIN siparisler s ON s.id = k.siparis_id
      WHERE s.sube_id = ? AND s.durum IN ('beklemede', 'gonderildi', 'kismi_teslim') GROUP BY k.ilac_id`).all(subeId)
    .filter((r) => r.adet > 0).map((r) => [r.ilac_id, r.adet]));
}

function urunBilgileri(b, subeId, ilaclar) {
  const m = new Map();
  for (const parca of parcala(ilaclar)) {
    for (const r of b.prepare(`SELECT i.id, i.ad, i.barkod, i.kategori, COALESCE(s.stok, 0) AS stok
        FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
        WHERE 1 = 1${ilacKosulu('i.id', parca)}`).all(subeId, ...(parca || []))) m.set(r.id, r);
  }
  return m;
}

function sezonOku(h) {
  const once = h.gecen_yil_onceki_30;
  const sonra = h.gecen_yil_sonraki_30;
  if (once < EN_AZ_SATIS || sonra < EN_AZ_SATIS) return { gecen_yil_onceki_30: once, gecen_yil_sonraki_30: sonra, katsayi: null, neden: 'yetersiz_veri' };
  return { gecen_yil_onceki_30: once, gecen_yil_sonraki_30: sonra, katsayi: y2(Math.min(3, sonra / once)), neden: null };
}

// Bir ürünün tam değerlendirmesi. Bütün girdiler önceden toplu okunmuş olur.
function urunDegerlendir(u, g) {
  const { gun, bugun, hedefGun, teminVarsayilan } = g.secenek;
  const h = g.hizlar.get(u.id) || { son_7: 0, son_30: 0, onceki_30: 0, son_90: 0, gecen_yil_onceki_30: 0, gecen_yil_sonraki_30: 0 };
  const gunluk = h.son_30 / 30;
  const stok = stokOzeti(u.stok, g.partiler.get(u.id) || []);
  const kalan = Math.max(0, u.stok);
  const yeterlilik = gunluk > 0 ? Math.floor(kalan / gunluk) : null;
  const karlilik = karlilikHesapla(g.karlilik(u.id, 1));
  const onceki = karlilikHesapla(g.karlilik(u.id, 0));
  const alis = alisOzeti(g.alislar.get(u.id));
  const iade = g.iadeler.get(u.id) || { adet: 0, bilinen_maliyet: 0, bilinmeyen_adet: 0, iade_faturasi_adet: 0 };
  const sonSatis = g.sonSatislar.get(u.id) || null;
  const depo = g.sonDepolar.get(u.id) || null;
  const teslim = depo && g.teslim.get(depo.tedarikci_id);
  const teminGun = teslim ? teslim.gun : teminVarsayilan;
  const yolda = g.yolda.get(u.id) || 0;
  const sezon = sezonOku(h);
  const sktListe = sktRiski(g.partiler.get(u.id) || [], gunluk, bugun).filter((p) => p.kalan_gun !== null && p.kalan_gun <= SKT_UFUK);
  const sktRisk = sktListe.reduce((t, p) => t + p.risk, 0);
  const sktYakin = sktListe.filter((p) => p.kalan_gun >= 0 && p.kalan_gun <= SKT_YAKIN_GUN);

  const belirsizlik = [];
  if (!karlilik.kesin && karlilik.neden === 'satis_maliyeti_eksik') {
    belirsizlik.push({ alan: 'karlilik', neden: 'satis_maliyeti_eksik', mesaj: `${karlilik.maliyet_kaynagi.bilinmeyen_adet} satılan adedin maliyeti bilinmiyor; kâr kesin hesaplanmadı.` });
  }
  if (stok.neden) belirsizlik.push({ alan: 'stok_maliyeti', neden: stok.neden, mesaj: `${stok.maliyeti_bilinmeyen_adet} stok adedinin mal kabul maliyeti bilinmiyor.` });
  if (stok.parti_stok_farki !== 0) belirsizlik.push({ alan: 'stok', neden: 'parti_stok_uyusmazligi', mesaj: `Stok (${u.stok}) ile parti toplamı (${stok.parti_toplami}) farklı.` });
  if (h.son_90 < EN_AZ_SATIS) belirsizlik.push({ alan: 'satis_hizi', neden: 'yetersiz_satis_verisi', mesaj: `Son 90 günde ${h.son_90} net satış var; satış hızı güvenilir değil.` });
  if (alis.neden === 'donemde_alis_yok' && karlilik.satilan_adet > 0) belirsizlik.push({ alan: 'alis', neden: 'donemde_alis_yok', mesaj: `Son ${gun} günde kayıtlı alış yok.` });

  const etiketler = [];
  if (alis.gelen_adet >= 10 && alis.gelen_adet >= 2 * Math.max(karlilik.net_satilan_adet, 1)) etiketler.push('cok_alinip_az_satilan');
  if (kalan > 0 && (!sonSatis || gunFarki(sonSatis, bugun) > UZUN_SATISSIZ_GUN)) etiketler.push('uzun_suredir_satilmayan');
  if (yeterlilik !== null && yeterlilik > FAZLA_STOK_GUN && h.son_90 >= EN_AZ_SATIS) etiketler.push('fazla_stok');
  if (h.son_90 >= EN_AZ_SATIS && gunluk > 0 && (yeterlilik ?? 0) < teminGun) etiketler.push('yetersiz_stok');
  if (karlilik.kesin && karlilik.brut_kar < 0) etiketler.push('zararina_satilan');
  if (karlilik.kesin && onceki.kesin && karlilik.brut_kar_marji !== null && onceki.brut_kar_marji !== null
    && onceki.brut_kar_marji - karlilik.brut_kar_marji >= MARJ_DUSUS_PUANI) etiketler.push('marji_dusen');
  if (sktYakin.length) etiketler.push('skt_yaklasan');
  if (sktRisk > 0) etiketler.push('skt_satilamaz');

  // Öneriler: her biri mesaj ve dayandığı veriyle döner. Sipariş oluşturulmaz.
  const oneriler = [];
  if (h.son_30 > 0) {
    oneriler.push({
      tur: 'stok_suresi',
      mesaj: `Bu üründen son 30 günde ${sayiMetni(h.son_30)} adet satıldı. Mevcut stok ${sayiMetni(kalan)} adet. `
        + `Mevcut satış hızına göre yaklaşık ${sayiMetni(yeterlilik)} günlük stok var.`,
      veri: { son_30: h.son_30, stok: kalan, gun: yeterlilik }
    });
  } else if (kalan > 0) {
    oneriler.push({ tur: 'satis_yok', mesaj: `Son 30 günde satış yok. Mevcut stok ${sayiMetni(kalan)} adet.`, veri: { son_90: h.son_90, stok: kalan, son_satis: sonSatis } });
  }
  if (sktRisk > 0) {
    oneriler.push({
      tur: 'skt',
      mesaj: 'Bu ürünün son kullanma tarihi yaklaşmasına rağmen stok miktarı satış hızının üzerinde. '
        + `Satış hızıyla yaklaşık ${sayiMetni(sktRisk)} adet son kullanma tarihine kadar satılamayabilir; yeni sipariş vermeden önce değerlendirin.`,
      veri: { riskli_adet: sktRisk, partiler: sktListe.filter((p) => p.risk > 0).map((p) => ({ parti_id: p.id, parti_no: p.parti_no, skt: p.skt, miktar: p.miktar, risk: p.risk })) }
    });
  }
  const sonAy = g.sonAyAlis.get(u.id) || 0;
  const satisArtisi = h.onceki_30 > 0 ? (h.son_30 - h.onceki_30) / h.onceki_30 : null;
  if (yolda > 0 && sonAy > 0 && yolda >= 2 * sonAy && (satisArtisi === null || satisArtisi < 0.5)) {
    oneriler.push({
      tur: 'siparis_fazlasi',
      mesaj: `Geçen ay alınan miktarın (${sayiMetni(sonAy)} adet) ${sayiMetni(y2(yolda / sonAy))} katı (${sayiMetni(yolda)} adet) sipariş edilmiş. Satışlarda benzer bir artış bulunmuyor.`,
      veri: { yolda, son_30_alis: sonAy, son_30: h.son_30, onceki_30: h.onceki_30 }
    });
  }
  if (karlilik.kampanyali_pay !== null && karlilik.kampanyali_pay >= KAMPANYA_PAYI && karlilik.satilan_adet >= EN_AZ_SATIS) {
    oneriler.push({
      tur: 'kampanya',
      mesaj: `Son ${gun} gün satışlarının ${yuzdeMetni(karlilik.kampanyali_pay)} kadarı kampanyalı; kampanya bitince satış hızı düşebilir.`,
      veri: { kampanyali_pay: karlilik.kampanyali_pay }
    });
  }
  if (sezon.katsayi !== null && sezon.katsayi >= 1.3) {
    oneriler.push({
      tur: 'sezon',
      mesaj: `Geçen yıl önümüzdeki 30 günde ${sayiMetni(sezon.gecen_yil_sonraki_30)} adet satıldı; önceki 30 güne göre ${sayiMetni(sezon.katsayi)} kat.`,
      veri: sezon
    });
  }
  if (karlilik.kesin && karlilik.brut_kar < 0) {
    oneriler.push({ tur: 'zarar', mesaj: `Son ${gun} günde satış geliri satılan ürün maliyetinin altında: brüt kâr ${paraMetni(karlilik.brut_kar)}.`, veri: { brut_kar: karlilik.brut_kar } });
  }

  let siparis = null;
  if (h.son_90 >= EN_AZ_SATIS && gunluk > 0 && sktRisk === 0) {
    const talep = gunluk * (sezon.katsayi && sezon.katsayi > 1 ? sezon.katsayi : 1);
    const ihtiyac = Math.ceil(talep * (hedefGun + teminGun));
    const adet = ihtiyac - kalan - yolda;
    if (adet > 0) {
      siparis = { istenen_adet: adet, ihtiyac, stok: kalan, yolda, hedef_gun: hedefGun, temin_gun: teminGun, temin_kaynagi: teslim ? 'gecmis_siparisler' : 'varsayilan' };
      oneriler.push({
        tur: 'siparis',
        mesaj: `${hedefGun} gün satış ve ${teminGun} gün teslim süresi için yaklaşık ${sayiMetni(ihtiyac)} adet gerekir; stokta ${sayiMetni(kalan)}, yolda ${sayiMetni(yolda)} adet var. `
          + `Önerilen sipariş ${sayiMetni(adet)} adet. Sipariş yalnızca onayınızla oluşturulur.`,
        veri: siparis
      });
    }
  }

  return {
    ilac_id: u.id,
    ad: u.ad,
    barkod: u.barkod,
    kategori: u.kategori,
    alis,
    tedarikci_iadesi: iade,
    satis: karlilik,
    onceki_donem: { gelir: onceki.gelir, brut_kar: onceki.brut_kar, brut_kar_marji: onceki.brut_kar_marji, kesin: onceki.kesin },
    stok,
    hiz: {
      ...h,
      gunluk_30: y2(gunluk),
      yeterlilik_gun: yeterlilik,
      // Geçmiş stok anlık görüntüsü olmadığından devir hızı mevcut stokla yaklaşık hesaplanır.
      yillik_devir_hizi: kalan > 0 && h.son_90 > 0 ? y2(((h.son_90 / 90) * 365) / kalan) : null,
      son_satis: sonSatis,
      satilmayan_gun: sonSatis ? gunFarki(sonSatis, bugun) : null,
      sezon
    },
    skt: {
      en_yakin: sktListe.find((p) => p.skt)?.skt ?? (g.partiler.get(u.id) || []).find((p) => p.skt)?.skt ?? null,
      riskli_adet: sktRisk,
      yaklasan_parti: sktYakin.length
    },
    tedarikci: depo ? { ...depo, teslim_gun: teslim ? teslim.gun : null } : null,
    yolda,
    etiketler,
    belirsizlik,
    oneriler,
    siparis
  };
}

function seceneklerOku(sorgu = {}) {
  const bugun = gecerliGun(sorgu.bugun) ? sorgu.bugun : yerelGun();
  const gun = secenekOku(sorgu.gun, DONEMLER, VARSAYILAN_DONEM);
  if (gun === null) return { hata: `Dönem ${DONEMLER.join(', ')} günden biri olmalı` };
  const hedefGun = secenekOku(sorgu.hedef_gun, HEDEF_GUNLER, VARSAYILAN_HEDEF);
  if (hedefGun === null) return { hata: `Hedef gün ${HEDEF_GUNLER.join(', ')} olmalı` };
  const teminVarsayilan = tamSayiOku(sorgu.temin_gun, VARSAYILAN_TEMIN, 1, 60);
  if (teminVarsayilan === null) return { hata: 'Teslim süresi 1 ile 60 gün arasında olmalı' };
  const limit = tamSayiOku(sorgu.limit, LISTE_VARSAYILAN, 1, LISTE_EN_COK);
  if (limit === null) return { hata: `Liste boyu 1 ile ${LISTE_EN_COK} arasında olmalı` };
  const etiket = sorgu.etiket === undefined || sorgu.etiket === '' ? null : String(sorgu.etiket);
  if (etiket !== null && !Object.hasOwn(ETIKETLER, etiket)) return { hata: 'Bilinmeyen etiket' };
  return { bugun, gun, hedefGun, teminVarsayilan, limit, etiket };
}

// Ortak veri toplama. ilaclar null ise şubede stoğu, satışı, alışı ya da açık siparişi olan bütün ürünler.
function veriTopla(b, subeId, secenek, ilaclar = null) {
  const { bugun, gun } = secenek;
  const bas = gunEkle(bugun, -(gun - 1));
  const { hizlar, kaynak } = satisHizlari(b, subeId, bugun, ilaclar);
  const { alislar: alisHaritasi, kapsam_disi } = alislar(b, subeId, bas, bugun, ilaclar);
  const sonAyAlis = new Map();
  const ayBas = gunEkle(bugun, -29);
  for (const [id, a] of alisHaritasi) {
    const n = a.satirlar.filter((s) => s.tarih >= ayBas).reduce((t, s) => t + s.adet + s.mf, 0);
    if (n > 0) sonAyAlis.set(id, n);
  }
  return {
    secenek,
    hizlar,
    hiz_kaynagi: kaynak,
    karlilik: karlilikVerisi(b, subeId, bugun, gun, ilaclar),
    alislar: alisHaritasi,
    alis_kapsam_disi: kapsam_disi,
    sonAyAlis,
    iadeler: depoIadeleri(b, subeId, bas, bugun, ilaclar),
    partiler: partiler(b, subeId, ilaclar),
    sonSatislar: sonSatislar(b, subeId, ilaclar),
    sonDepolar: sonDepolar(b, subeId),
    teslim: teslimSureleri(b, subeId, bugun),
    yolda: yoldakiler(b, subeId)
  };
}

function ilgiliUrunler(b, subeId, g) {
  const idler = new Set([...g.hizlar.keys(), ...g.karlilik.idler(), ...g.alislar.keys(), ...g.iadeler.keys(), ...g.partiler.keys(), ...g.yolda.keys()]);
  const bilgiler = urunBilgileri(b, subeId, null);
  for (const [id, u] of bilgiler) if (u.stok > 0) idler.add(id);
  return [...idler].map((id) => bilgiler.get(id)).filter(Boolean);
}

// Şube listesi: özet, etiket sayıları ve sıralı ürünler. Kesin olmayan kârlar toplamlara girmez, sayıları ayrıca döner.
function analizListesi(b, subeId, sorgu = {}) {
  const secenek = seceneklerOku(sorgu);
  if (secenek.hata) return secenek;
  const g = veriTopla(b, subeId, secenek);
  const urunler = ilgiliUrunler(b, subeId, g).map((u) => urunDegerlendir(u, g));
  const ozet = {
    urun: urunler.length,
    gelir: 0,
    kesin_karli_urun: 0,
    belirsiz_karli_urun: 0,
    kesin_gelir: 0,
    satilan_urun_maliyeti: 0,
    brut_kar: 0,
    brut_kar_marji: null,
    stok_maliyeti_bilinen: 0,
    stok_maliyeti_bilinmeyen_adet: 0,
    etiketler: Object.fromEntries(Object.keys(ETIKETLER).map((e) => [e, 0]))
  };
  let gelirK = 0;
  let kesinGelirK = 0;
  let maliyetK = 0;
  let stokK = 0;
  for (const u of urunler) {
    if (u.satis.gelir !== null) gelirK += kurusa(u.satis.gelir);
    if (u.satis.kesin) {
      ozet.kesin_karli_urun += 1;
      kesinGelirK += kurusa(u.satis.gelir);
      maliyetK += kurusa(u.satis.satilan_urun_maliyeti);
    } else if (u.satis.neden === 'satis_maliyeti_eksik') ozet.belirsiz_karli_urun += 1;
    stokK += kurusa(u.stok.bilinen_stok_maliyeti);
    ozet.stok_maliyeti_bilinmeyen_adet += u.stok.maliyeti_bilinmeyen_adet;
    for (const e of u.etiketler) ozet.etiketler[e] += 1;
  }
  ozet.gelir = tl(gelirK);
  ozet.kesin_gelir = tl(kesinGelirK);
  ozet.satilan_urun_maliyeti = tl(maliyetK);
  ozet.brut_kar = tl(kesinGelirK - maliyetK);
  ozet.brut_kar_marji = kesinGelirK > 0 ? y2(((kesinGelirK - maliyetK) / kesinGelirK) * 100) : null;
  ozet.stok_maliyeti_bilinen = tl(stokK);
  const suzulen = secenek.etiket ? urunler.filter((u) => u.etiketler.includes(secenek.etiket)) : urunler;
  suzulen.sort((a, c) => c.etiketler.length - a.etiketler.length || (c.satis.gelir ?? 0) - (a.satis.gelir ?? 0)
    || c.stok.bilinen_stok_maliyeti - a.stok.bilinen_stok_maliyeti || a.ad.localeCompare(c.ad, 'tr'));
  return {
    bugun: secenek.bugun,
    gun: secenek.gun,
    donemler: DONEMLER,
    hiz_kaynagi: g.hiz_kaynagi,
    etiket_adlari: ETIKETLER,
    ozet,
    alis_kapsam_disi: g.alis_kapsam_disi,
    toplam: suzulen.length,
    urunler: suzulen.slice(0, secenek.limit),
    aciklama: 'Satılan ürün maliyeti yalnız satılan adetten hesaplanır; alınan stok maliyete yazılmaz. '
      + 'Maliyeti bilinmeyen satış varsa kâr kesin sayılmaz ve toplamlara girmez. Tahminler geçmiş satış hızına dayanır.',
    uyari: GECMIS_UYARISI
  };
}

// Tek ürün: değerlendirme ve kaynak belgeler (alış satırları, satış-parti-mal kabul bağı, iadeler, partiler).
function urunAnalizi(b, subeId, ilacId, sorgu = {}) {
  const secenek = seceneklerOku(sorgu);
  if (secenek.hata) return secenek;
  const id = Number(ilacId);
  const bilgi = Number.isSafeInteger(id) && id > 0 ? urunBilgileri(b, subeId, [id]).get(id) : null;
  if (!bilgi) return { hata: 'Ürün bulunamadı', kod: 404 };
  const g = veriTopla(b, subeId, secenek, [id]);
  const sonuc = urunDegerlendir(bilgi, g);
  const bas = gunEkle(secenek.bugun, -(secenek.gun - 1));
  const alisKaynaklari = (g.alislar.get(id)?.satirlar || []).slice(-KAYNAK_EN_COK).reverse().map((s) => ({
    tarih: s.tarih, kaynak: s.kaynak, depo: s.depo, belge_no: s.belge_no, ucretli_adet: s.adet, mf_adet: s.mf,
    birim_maliyet: s.birim_maliyet, vergi_bazi: s.vergi_bazi, para_birimi: s.para_birimi, baglanti: s.baglanti
  }));
  const satislar = b.prepare(`SELECT sk.id AS kalem_id, sa.id AS satis_id, ${sqlYerelGun('sa.tarih')} AS tarih, sk.adet,
      ROUND(${netCiro()}, 2) AS gelir, sk.alis_fiyati, sk.kampanya_adi
    FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id
    WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND sk.ilac_id = ? AND sa.tarih >= ? AND sa.tarih < ? ORDER BY sa.tarih DESC, sk.id DESC LIMIT ?`)
    .all(subeId, id, yerelGunUtcBaslangic(bas), yerelGunUtcBitis(secenek.bugun), KAYNAK_EN_COK);
  const partiSorgu = b.prepare(`SELECT skp.parti_id, skp.adet, p.parti_no, p.skt, p.kaynak FROM satis_kalemi_partileri skp
    LEFT JOIN ilac_partileri p ON p.id = skp.parti_id WHERE skp.satis_kalem_id = ? ORDER BY skp.id`);
  const kabulSorgu = b.prepare(`SELECT mkk.mal_kabul_id, mkk.id AS kalem_id, mkk.adet, mkk.mf, mkk.birim_maliyet, mkk.fatura_kalem_id, mk.fatura_id
    FROM mal_kabul_kalemleri mkk JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id WHERE mkk.ilac_id = ? AND mkk.parti_id = ? AND mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL ORDER BY mkk.id`);
  const kabulOnbellek = new Map();
  const kabuller = (partiId) => {
    if (partiId === null) return [];
    if (!kabulOnbellek.has(partiId)) {
      kabulOnbellek.set(partiId, kabulSorgu.all(id, partiId, subeId).map((k) => ({
        mal_kabul_id: k.mal_kabul_id, kalem_id: k.kalem_id, gelen_adet: k.adet + k.mf, birim_maliyet: k.birim_maliyet,
        fatura_id: k.fatura_id ?? null, fatura_kalem_id: k.fatura_kalem_id ?? null,
        api: k.fatura_id ? `/api/faturalar/${k.fatura_id}` : `/api/mal-kabul/${k.mal_kabul_id}`
      })));
    }
    return kabulOnbellek.get(partiId);
  };
  const satisKaynaklari = satislar.map((s) => {
    const partiBag = partiSorgu.all(s.kalem_id).map((p) => {
      const k = kabuller(p.parti_id);
      const maliyetli = k.filter((x) => x.birim_maliyet > 0 && x.gelen_adet > 0);
      const gelen = maliyetli.reduce((t, x) => t + x.gelen_adet, 0);
      return {
        parti_id: p.parti_id, parti_no: p.parti_no ?? null, skt: p.skt ?? null, adet: p.adet, parti_kaynagi: p.kaynak ?? null,
        birim_maliyet: gelen > 0 ? y2(maliyetli.reduce((t, x) => t + x.birim_maliyet * x.gelen_adet, 0) / gelen) : null,
        mal_kabuller: k
      };
    });
    const partiAdet = partiBag.filter((p) => p.birim_maliyet !== null).reduce((t, p) => t + p.adet, 0);
    const maliyetKaynagi = partiAdet >= s.adet ? 'parti' : partiAdet > 0 ? (s.alis_fiyati > 0 ? 'parti_ve_satis_kaydi' : 'kismi_parti')
      : s.alis_fiyati > 0 ? 'satis_kaydi' : 'bilinmiyor';
    return { ...s, alis_fiyati: s.alis_fiyati > 0 ? s.alis_fiyati : null, maliyet_kaynagi: maliyetKaynagi, partiler: partiBag, baglanti: { api: `/api/satislar/${s.satis_id}` } };
  });
  const musteriIadeleri = b.prepare(`SELECT ia.id AS iade_id, ia.satis_id, ik.satis_kalem_id, ${sqlYerelGun('ia.tarih')} AS tarih, ik.adet, ik.tutar, ia.stoga_alindi
    FROM iadeler ia JOIN iade_kalemleri ik ON ik.iade_id = ia.id
    WHERE ${iptalsizIade('ia')} AND ia.sube_id = ? AND ik.ilac_id = ? AND ia.tarih >= ? AND ia.tarih < ? ORDER BY ia.tarih DESC LIMIT ?`)
    .all(subeId, id, yerelGunUtcBaslangic(bas), yerelGunUtcBitis(secenek.bugun), KAYNAK_EN_COK)
    .map((r) => ({ ...r, stoga_alindi: r.stoga_alindi === 1 }));
  const tedarikciIadeleri = b.prepare(`SELECT d.id AS depo_iade_id, k.id AS kalem_id, ${sqlYerelGun('d.tarih')} AS tarih, d.belge_no, k.parti_id, k.parti_no,
      k.adet, CASE WHEN k.birim_maliyet > 0 THEN ROUND(k.birim_maliyet, 2) END AS birim_maliyet, t.firma_adi AS depo
    FROM depo_iadeleri d JOIN depo_iade_kalemleri k ON k.iade_id = d.id LEFT JOIN tedarikciler t ON t.id = d.tedarikci_id
    WHERE d.sube_id = ? AND d.geri_alma_tarihi IS NULL AND k.ilac_id = ? AND d.tarih >= ? AND d.tarih < ? ORDER BY d.tarih DESC LIMIT ?`)
    .all(subeId, id, yerelGunUtcBaslangic(bas), yerelGunUtcBitis(secenek.bugun), KAYNAK_EN_COK);
  const stokPartileri = (g.partiler.get(id) || []).map((p) => ({
    parti_id: p.id, parti_no: p.parti_no, skt: p.skt, miktar: p.miktar, parti_kaynagi: p.kaynak,
    birim_maliyet: p.maliyet > 0 ? y2(p.maliyet) : null, maliyet_kaynagi: p.maliyet > 0 ? 'mal_kabul' : 'bilinmiyor', mal_kabuller: kabuller(p.id)
  }));
  // Geçmiş maliyet notu (son 90 günde daha düşük maliyetli depo): Paket 11.
  const gecmis = fiyatGecmisi(b, subeId, id, { bugun: secenek.bugun, vergi: 'haric' });
  const notlar = gecmis.gruplar.map((gr) => gr.satin_alma_notu).filter(Boolean);
  for (const n of notlar) sonuc.oneriler.push({ tur: 'ucuz_depo', mesaj: n.mesaj, veri: n });
  return {
    bugun: secenek.bugun,
    gun: secenek.gun,
    hiz_kaynagi: g.hiz_kaynagi,
    ...sonuc,
    kaynaklar: {
      alislar: alisKaynaklari,
      alis_kapsam_disi: g.alis_kapsam_disi,
      satislar: satisKaynaklari,
      musteri_iadeleri: musteriIadeleri,
      tedarikci_iadeleri: tedarikciIadeleri,
      stok_partileri: stokPartileri,
      sinir: KAYNAK_EN_COK
    },
    uyari: GECMIS_UYARISI
  };
}

// Satın alma önerileri: siparişler ekranındaki onaylı akışın (POST /api/siparisler/oneri) beklediği grup biçiminde.
// Bu işlev hiçbir kayıt yazmaz. Tahmini fiyat boş döner; onayda katalog alış fiyatı kullanılır, geçmiş maliyet yalnız bilgi.
function satinAlmaOnerileri(b, subeId, sorgu = {}) {
  const tedarikciId = sorgu.tedarikci_id === undefined ? null : Number(sorgu.tedarikci_id);
  if (tedarikciId !== null && (!Number.isSafeInteger(tedarikciId) || tedarikciId <= 0)) return { hata: 'Tedarikçi geçersiz' };
  const secenek = seceneklerOku(sorgu);
  if (secenek.hata) return secenek;
  const g = veriTopla(b, subeId, secenek);
  const urunler = ilgiliUrunler(b, subeId, g).map((u) => urunDegerlendir(u, g));
  const gruplar = new Map();
  const bilgiler = [];
  let notSayisi = 0;
  for (const u of urunler) {
    const bilgi = u.oneriler.filter((o) => o.tur !== 'siparis' && o.tur !== 'stok_suresi');
    if (!u.siparis) {
      if (bilgi.length) bilgiler.push({ ilac_id: u.ilac_id, ad: u.ad, etiketler: u.etiketler, oneriler: bilgi, belirsizlik: u.belirsizlik });
      continue;
    }
    if (notSayisi < NOT_EN_COK) {
      notSayisi += 1;
      for (const gr of fiyatGecmisi(b, subeId, u.ilac_id, { bugun: secenek.bugun, vergi: 'haric' }).gruplar) {
        if (gr.satin_alma_notu) bilgi.push({ tur: 'ucuz_depo', mesaj: gr.satin_alma_notu.mesaj, veri: gr.satin_alma_notu });
      }
    }
    const anahtar = u.tedarikci ? u.tedarikci.tedarikci_id : 0;
    if (!gruplar.has(anahtar)) {
      gruplar.set(anahtar, {
        tedarikci_id: u.tedarikci ? u.tedarikci.tedarikci_id : null,
        tedarikci: u.tedarikci ? u.tedarikci.ad : 'Depo seçilmeli (alım geçmişi yok)',
        vade_gun: u.tedarikci ? u.tedarikci.vade_gun : null,
        teslim_gun: u.tedarikci ? u.tedarikci.teslim_gun : null,
        kalemler: []
      });
    }
    gruplar.get(anahtar).kalemler.push({
      ilac_id: u.ilac_id,
      ad: u.ad,
      istenen_adet: u.siparis.istenen_adet,
      tahmini_birim_fiyat: null,
      son_ortalama_maliyet: u.alis.ortalama_maliyet,
      maliyet_vergi_bazi: u.alis.ortalama_vergi_bazi,
      stok: u.siparis.stok,
      yolda: u.siparis.yolda,
      hiz: { son_7: u.hiz.son_7, son_30: u.hiz.son_30, son_90: u.hiz.son_90, gunluk_30: u.hiz.gunluk_30, yeterlilik_gun: u.hiz.yeterlilik_gun },
      hedef_gun: u.siparis.hedef_gun,
      temin_gun: u.siparis.temin_gun,
      temin_kaynagi: u.siparis.temin_kaynagi,
      gerekce: u.oneriler.filter((o) => o.tur === 'stok_suresi' || o.tur === 'siparis').map((o) => o.mesaj),
      bilgiler: bilgi.map((o) => o.mesaj),
      belirsizlik: u.belirsizlik
    });
  }
  const liste = [...gruplar.values()];
  for (const gr of liste) gr.kalemler.sort((a, c) => (a.hiz.yeterlilik_gun ?? -1) - (c.hiz.yeterlilik_gun ?? -1) || a.ad.localeCompare(c.ad, 'tr'));
  liste.sort((a, c) => (a.tedarikci_id ? 0 : 1) - (c.tedarikci_id ? 0 : 1) || c.kalemler.length - a.kalemler.length);
  bilgiler.sort((a, c) => c.oneriler.length - a.oneriler.length || a.ad.localeCompare(c.ad, 'tr'));
  return {
    bugun: secenek.bugun,
    gun: secenek.gun,
    hedef_gun: secenek.hedefGun,
    temin_gun: secenek.teminVarsayilan,
    hiz_kaynagi: g.hiz_kaynagi,
    siparis_olusturuldu: false,
    onay_gerekli: true,
    gruplar: tedarikciId === null ? liste : liste.filter((g) => g.tedarikci_id === tedarikciId),
    bilgiler: tedarikciId === null ? bilgiler.slice(0, secenek.limit) : [],
    bilgi_toplam: tedarikciId === null ? bilgiler.length : 0,
    uyari: ONERI_UYARISI + ' ' + GECMIS_UYARISI
  };
}

// İstek sorgusundan yalnız tanınan metin alanları alınır (dizi ya da nesne parametreler reddedilir).
const SORGU_ALANLARI = ['gun', 'hedef_gun', 'temin_gun', 'limit', 'etiket', 'tedarikci_id'];
function sorguSec(query = {}) {
  const sorgu = {};
  for (const alan of SORGU_ALANLARI) {
    const v = query[alan];
    if (v === undefined) continue;
    if (typeof v !== 'string') return { hata: 'Geçersiz sorgu parametresi' };
    sorgu[alan] = v;
  }
  return sorgu;
}

// Rotalar için ortak yanıt: iş ağır okuma işçisinde, şubenin kendi verisiyle çalışır.
async function rotaYanitla(req, res, { tur, subeId, ilacId = null }) {
  const sorgu = sorguSec(req.query);
  if (sorgu.hata) return res.status(400).json({ error: sorgu.hata });
  const agirIsler = require('./agirIs');
  const sonuc = await agirIsler.calistir('alisStokAnalizi', { tur, subeId, ilacId, sorgu });
  if (sonuc?.hata) return res.status(sonuc.kod || 400).json({ error: sonuc.hata });
  res.set('Cache-Control', 'private, no-store');
  return res.json(sonuc);
}

// Ağır okuma işçisi (agirIs.js) giriş noktası.
function agirIs(baglanti, { tur, subeId, sorgu, ilacId }) {
  if (tur === 'urun') return urunAnalizi(baglanti, subeId, ilacId, sorgu);
  if (tur === 'oneri') return satinAlmaOnerileri(baglanti, subeId, sorgu);
  return analizListesi(baglanti, subeId, sorgu);
}

module.exports = {
  DONEMLER,
  ETIKETLER,
  ONERI_UYARISI,
  analizListesi,
  urunAnalizi,
  satinAlmaOnerileri,
  karlilikHesapla,
  stokOzeti,
  agirIs,
  rotaYanitla
};
