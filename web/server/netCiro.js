// Ciro kurali tek yerdedir. Ciro = iptal edilmemis satislar - iadeler. Satis kendi gununden, iade yapildigi gunden sayilir:
// bugun alinan iade dunun cirosunu degistirmez, kapanmis gunler oynamaz. Satis iptali iki tarafta da sayilmaz (satisIptali.js).
const { iptalsizSatis, iptalsizIade } = require('./satisIptali');

// Kalemin gercek (tahsil edilen) tutari: satis_kalemleri.ara_toplam kampanya sonrasi tutardir; satis geneline
// uygulanan yuzde indirim ve puanla odenen kisim kaleme yazilmaz. Odenen tutar (toplam_tutar) kalemlere iadedeki gibi
// (satirPaylari.js) satir sirasiyla biriktirilip kurusa yuvarlanarak bolunur: tamami iade edilen urun tam sifira iner.
// Payda satistaki ara_toplam'dir, kalemlerin toplami degil: kalem eklenirken tetikleyici sonraki kalemi bilmeden hesaplar.
// SGK recetesinde indirim_tutari yaziyla durur, toplamdan dusulmemistir; bu yuzden oran toplam_tutar'dan alinir.
// Sorguda satislar tablosu "sa", kalem "sk" adiyla gecmelidir; tetikleyicide NEW / OLD verilir.
const kalemPayi = (k, sa, pay) => {
  const brut = `(${sa}.ara_toplam - COALESCE(${sa}.kampanya_indirimi, 0))`;
  const biriken = (kurus) => `ROUND(ROUND(${sa}.toplam_tutar * 100) * (${kurus}) / ROUND(${brut} * 100))`;
  return `(CASE WHEN ${brut} <= 0 OR ABS(${brut} - ${sa}.toplam_tutar) < 0.005 THEN ${k}.ara_toplam ELSE
  ${pay((kurus) => `(${biriken(kurus)} - ${biriken(`${kurus} - ROUND(${k}.ara_toplam * 100)`)}) / 100.0`)} END)`;
};
const netCiro = (k = 'sk', sa = 'sa') => kalemPayi(k, sa, (fark) => `(SELECT ${fark('b.kurus')} FROM (SELECT SUM(ROUND(o.ara_toplam * 100)) AS kurus
   FROM satis_kalemleri o WHERE o.satis_id = ${k}.satis_id AND o.id <= ${k}.id) b)`);
// Ayni tutar satir satir alt sorgu calistirmadan. Yalniz satisin BUTUN kalemlerini okuyan sorguda kullanilir: kalem suzulurse birikim eksik kalir.
const netCiroPencere = kalemPayi('sk', 'sa', (fark) => fark('SUM(ROUND(sk.ara_toplam * 100)) OVER (PARTITION BY sk.satis_id ORDER BY sk.id)'));

const ek = (sutunlar) => (sutunlar ? `, ${sutunlar}` : '');

// Ciroyu olusturan fisler: satis arti, iade eksi satirdir. satisKosulu "sa", iadeKosulu "i" adini kullanir ve parametreleri
// bu sirayla verilir. sutunlar iki tarafta da satisin alanlaridir (sa.kullanici_id gibi): iade, satisi yapandan ve
// satisin musterisinden duser.
const satisFisleri = (kosul, sutunlar) => `
  SELECT 1 AS satis, sa.tarih, sa.toplam_tutar AS satis_tutari, 0 AS iade_tutari, sa.toplam_tutar AS ciro${ek(sutunlar)}
  FROM satislar sa WHERE ${iptalsizSatis('sa')} AND ${kosul}`;
const iadeFisleri = (kosul, sutunlar) => `
  SELECT 0 AS satis, i.tarih, 0 AS satis_tutari, i.toplam_tutar AS iade_tutari, -i.toplam_tutar AS ciro${ek(sutunlar)}
  FROM iadeler i CROSS JOIN satislar sa ON sa.id = i.satis_id WHERE ${iptalsizIade('i')} AND ${kosul}`;
const ciroFisleri = (satisKosulu, iadeKosulu, sutunlar) => `${satisFisleri(satisKosulu, sutunlar)} UNION ALL ${iadeFisleri(iadeKosulu, sutunlar)}`;

// Ayni kural urun satirlariyla. adet: satilan - donen. Stoga alinmayan iadenin maliyeti zarar olarak kalir.
// Alis fiyati 0 yazilmis satirin maliyeti bilinmiyordur: maliyet ve kar NULL kalir, ciro kar diye toplanmaz. SUM(kar) yalniz
// maliyeti bilinenleri toplar, hicbiri bilinmiyorsa NULL doner; MALIYETI_EKSIK kac satisin disarida kaldigini verir.
// sutunlar "sa" ve "sk" (satilan satir) alanlari olabilir; kosul yalniz satisa bakar, kalem suzgeci dis sorguya yazilir.
const maliyetVeKar = (birim, tutar, maliyet) => `CASE WHEN ${birim} > 0 THEN ${maliyet} END AS maliyet,
         CASE WHEN ${birim} > 0 THEN ${tutar} - (${maliyet}) END AS kar`;
const satisKalemleri = (kosul, sutunlar) => `
  SELECT sa.tarih, sa.id AS satis_id, sk.ilac_id, sk.ilac_adi, sk.adet AS satilan_adet, 0 AS iade_adet, sk.adet AS adet, ${netCiroPencere} AS ciro,
         ${maliyetVeKar('sk.alis_fiyati', netCiroPencere, 'sk.alis_fiyati * sk.adet')}${ek(sutunlar)}
  FROM satislar sa CROSS JOIN satis_kalemleri sk ON sk.satis_id = sa.id WHERE ${iptalsizSatis('sa')} AND ${kosul}`;
const iadeKalemleri = (kosul, sutunlar) => `
  SELECT i.tarih, i.satis_id, ik.ilac_id, ik.ilac_adi, 0 AS satilan_adet, ik.adet AS iade_adet, -ik.adet AS adet, -ik.tutar AS ciro,
         ${maliyetVeKar('ik.alis_fiyati', '-ik.tutar', 'CASE WHEN i.stoga_alindi = 1 THEN -ik.alis_fiyati * ik.adet ELSE 0 END')}${ek(sutunlar)}
  FROM iadeler i CROSS JOIN iade_kalemleri ik ON ik.iade_id = i.id
  CROSS JOIN satis_kalemleri sk ON sk.id = ik.satis_kalem_id CROSS JOIN satislar sa ON sa.id = i.satis_id
  WHERE ${iptalsizIade('i')} AND ${kosul}`;
const ciroKalemleri = (satisKosulu, iadeKosulu, sutunlar) => `${satisKalemleri(satisKosulu, sutunlar)} UNION ALL ${iadeKalemleri(iadeKosulu, sutunlar)}`;
const MALIYETI_EKSIK = 'COUNT(DISTINCT CASE WHEN satilan_adet <> 0 AND maliyet IS NULL THEN satis_id END)';

module.exports = { netCiro, ciroFisleri, iadeFisleri, ciroKalemleri, iadeKalemleri, MALIYETI_EKSIK };
