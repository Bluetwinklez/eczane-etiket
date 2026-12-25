// Aday okumaları aynı SQL ile bellek bağlantısında veya salt okunur işçide yürür.
const { iptalsizSatis } = require('./satisIptali');
const { yerelGun, sqlYerelGun } = require('./zaman');
const GUN_MS = 24 * 60 * 60 * 1000;

function bitisTahminleri(baglanti, subeId, filtre = {}) {
  if (filtre.takvim) return require('./kronikTakvim').tahminler(baglanti, subeId, filtre);
  const gunIfadesi = sqlYerelGun('sa.tarih');
  const kronikKosullar = ['i.kutu_gun > 0'];
  const satisKosullar = ['sa.musteri_id IS NOT NULL'];
  const params = [];
  const bugunTarihi = filtre.bugun || yerelGun();

  if (filtre.ilacId) {
    kronikKosullar.push('i.id = ?');
    params.push(filtre.ilacId);
  }
  if (subeId) {
    satisKosullar.push('sa.sube_id = ?');
    params.push(subeId);
  }
  if (filtre.musteriId) {
    satisKosullar.push('sa.musteri_id = ?');
    params.push(filtre.musteriId);
  }
  let bitisKosulu = 'h.bitis_tarihi IS NOT NULL';
  const tarihParams = [];
  if (filtre.gun !== undefined) {
    bitisKosulu = "h.bitis_tarihi BETWEEN date(?, '-30 days') AND date(?, '+' || ? || ' days')";
    tarihParams.push(bugunTarihi, bugunTarihi, Math.floor(filtre.gun));
  }
  if (subeId) params.push(subeId);

  const sql = `
    WITH kronik AS (
      SELECT i.id, i.kutu_gun
      FROM ilaclar i
      WHERE ${kronikKosullar.join(' AND ')}
    ),
    satis_gunluk AS (
      SELECT
        sa.musteri_id,
        sk.ilac_id,
        ${gunIfadesi} AS alim_gunu,
        sk.id AS satis_kalem_id,
        sk.adet AS satis_adet,
        i.kutu_gun
      FROM kronik i
      CROSS JOIN satis_kalemleri sk ON sk.ilac_id = i.id
      JOIN satislar sa ON sa.id = sk.satis_id
      WHERE ${iptalsizSatis('sa')} AND ${satisKosullar.join(' AND ')}
    ),
    alim_gunleri AS (
      SELECT *, MAX(alim_gunu) OVER (PARTITION BY musteri_id, ilac_id) AS son_alim
      FROM satis_gunluk
    ),
    son_kalemler AS MATERIALIZED (
      SELECT musteri_id, ilac_id, son_alim, satis_kalem_id, satis_adet, kutu_gun
      FROM alim_gunleri
      WHERE alim_gunu = son_alim
    ),
    iade_toplam AS (
      SELECT ik.satis_kalem_id, SUM(ik.adet) AS iade_adet
      FROM iade_kalemleri ik
      WHERE ik.satis_kalem_id IN (SELECT satis_kalem_id FROM son_kalemler)
      GROUP BY ik.satis_kalem_id
    ),
    net_son AS (
      SELECT
        sk.musteri_id,
        sk.ilac_id,
        sk.son_alim,
        sk.kutu_gun,
        COALESCE(SUM(sk.satis_adet), 0) - COALESCE(SUM(COALESCE(it.iade_adet, 0)), 0) AS adet
      FROM son_kalemler sk
      LEFT JOIN iade_toplam it ON it.satis_kalem_id = sk.satis_kalem_id
      GROUP BY sk.musteri_id, sk.ilac_id, sk.son_alim, sk.kutu_gun
      HAVING adet > 0
    ),
    hesap AS MATERIALIZED (
      SELECT
        n.musteri_id,
        n.ilac_id,
        n.son_alim,
        n.kutu_gun,
        n.adet,
        date(n.son_alim, '+' || (n.adet * n.kutu_gun) || ' days') AS bitis_tarihi
      FROM net_son n
    )
    SELECT
      h.musteri_id,
      m.ad_soyad,
      m.telefon,
      m.email,
      m.ileti_izni,
      h.ilac_id,
      i.ad AS ilac_adi,
      h.son_alim,
      h.adet,
      h.kutu_gun,
      h.bitis_tarihi,
      ih.tarih AS hatirlatildi
    FROM hesap h
    JOIN ilaclar i ON i.id = h.ilac_id
    JOIN musteriler m ON m.id = h.musteri_id
    LEFT JOIN ilac_hatirlatmalari ih
      ON ih.musteri_id = h.musteri_id
     AND ih.ilac_id = h.ilac_id
     AND ih.bitis_tarihi = h.bitis_tarihi
     ${subeId ? 'AND ih.sube_id = ?' : ''}
    WHERE ${bitisKosulu}
    ORDER BY h.bitis_tarihi ASC`;

  const bugunMs = new Date(bugunTarihi + 'T00:00:00Z').getTime();
  return baglanti
    .prepare(sql)
    .all(...params, ...tarihParams)
    .map((r) => ({
      musteri_id: r.musteri_id,
      ad_soyad: r.ad_soyad,
      telefon: r.telefon,
      email: r.email,
      ileti_izni: Boolean(r.ileti_izni),
      ilac_id: r.ilac_id,
      ilac_adi: r.ilac_adi,
      son_alim: r.son_alim,
      adet: r.adet,
      kutu_gun: r.kutu_gun,
      bitis_tarihi: r.bitis_tarihi,
      kalan_gun: Math.round((new Date(r.bitis_tarihi + 'T00:00:00Z').getTime() - bugunMs) / GUN_MS),
      hatirlatildi: r.hatirlatildi || null
    }));
}

// İade tutarı kuruşa yuvarlanmış birimle çarpılmaz: 6+1 kutu 99,86 TL ise 7 x 14,27 = 99,89 olurdu.
// Satırın alış tutarından tam birim bulunur; kayıtlı birimle uyuşmuyorsa kayıtlı birim geçerlidir.
function iadeBirimi({ birim_maliyet, alis_fiyati, adet, mf }) {
  if (birim_maliyet == null) return null;
  const kayitli = Math.round(birim_maliyet * 100) / 100;
  const tam = Math.round((alis_fiyati * adet * 1e8) / (adet + (mf || 0))) / 1e8;
  return Number.isFinite(tam) && Math.round(tam * 100) / 100 === kayitli ? tam : kayitli;
}

function iadeAdaylari(baglanti, subeId, sinir, cagrilan) {
  // Adayları bir kez çıkar. SQLite, iki eşleşme tablosuna otomatik dizinle erişebilir.
  return baglanti
    .prepare(
      `WITH adaylar AS MATERIALIZED (
         SELECT p.id AS parti_id, p.ilac_id, p.parti_no, p.skt, p.miktar, i.ad, i.barkod, i.alis_fiyati
         FROM ilac_partileri p
         JOIN ilaclar i ON i.id = p.ilac_id
         WHERE p.sube_id = ? AND p.miktar > 0 AND p.skt IS NOT NULL AND p.skt <= ?
         UNION
         SELECT p.id, p.ilac_id, p.parti_no, p.skt, p.miktar, i.ad, i.barkod, i.alis_fiyati
         FROM json_each(?) c CROSS JOIN ilac_partileri p ON p.id = c.value
         JOIN ilaclar i ON i.id = p.ilac_id
         WHERE p.sube_id = ? AND p.miktar > 0
       ),
       aday_ilaclar AS (
         SELECT DISTINCT ilac_id FROM adaylar
       ),
       kabuller AS MATERIALIZED (
         SELECT
           k.ilac_id,
           k.parti_no,
           mk.tedarikci_id,
           k.birim_maliyet,
           mk.tarih,
           mk.id AS mk_id,
           k.id AS kalem_id
         FROM aday_ilaclar ai
         CROSS JOIN mal_kabul_kalemleri k ON k.ilac_id = ai.ilac_id
         JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
         WHERE mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL
       ),
       -- Partiyi açan mal kabul: parti numarası yazılmamış partide de depo ve maliyet kendi alışından gelir
       kendi_kabul AS MATERIALIZED (
         SELECT parti_id, ilac_id, tedarikci_id, birim_maliyet, kalem_id
         FROM (
           SELECT
             k.parti_id,
             kb.ilac_id,
             kb.tedarikci_id,
             kb.birim_maliyet,
             kb.kalem_id,
             ROW_NUMBER() OVER (PARTITION BY k.parti_id ORDER BY kb.tarih DESC, kb.mk_id DESC, kb.kalem_id) AS rn
           FROM kabuller kb
           CROSS JOIN mal_kabul_kalemleri k ON k.id = kb.kalem_id
           WHERE k.parti_id IS NOT NULL
         )
         WHERE rn = 1
       ),
       parti_eslesme AS MATERIALIZED (
         SELECT ilac_id, parti_no, tedarikci_id, birim_maliyet, kalem_id
         FROM (
           SELECT
             ilac_id,
             parti_no,
             tedarikci_id,
             birim_maliyet,
             kalem_id,
             ROW_NUMBER() OVER (PARTITION BY ilac_id, parti_no ORDER BY tarih DESC, mk_id DESC, kalem_id) AS rn
           FROM kabuller
           WHERE parti_no IS NOT NULL AND parti_no != ''
         )
         WHERE rn = 1
       ),
       son_alis AS MATERIALIZED (
         SELECT ilac_id, tedarikci_id, birim_maliyet, kalem_id
         FROM (
           SELECT
             ilac_id,
             tedarikci_id,
             birim_maliyet,
             kalem_id,
             ROW_NUMBER() OVER (PARTITION BY ilac_id ORDER BY tarih DESC, mk_id DESC, kalem_id) AS rn
           FROM kabuller
         )
         WHERE rn = 1
       )
       SELECT
         a.parti_id,
         a.ilac_id,
         a.parti_no,
         a.skt,
         a.miktar,
         a.ad,
         a.barkod,
         a.alis_fiyati,
         CASE
           WHEN kk.parti_id IS NOT NULL THEN kk.tedarikci_id
           WHEN pe.ilac_id IS NOT NULL THEN pe.tedarikci_id
           WHEN sa.ilac_id IS NOT NULL THEN sa.tedarikci_id
           ELSE NULL
         END AS tedarikci_id,
         CASE
           WHEN kk.parti_id IS NOT NULL THEN kk.birim_maliyet
           WHEN pe.ilac_id IS NOT NULL THEN pe.birim_maliyet
           WHEN sa.ilac_id IS NOT NULL THEN sa.birim_maliyet
           ELSE NULL
         END AS kaynak_birim_maliyet,
         CASE
           WHEN kk.parti_id IS NOT NULL OR pe.ilac_id IS NOT NULL THEN 'parti'
           WHEN sa.ilac_id IS NOT NULL THEN 'son_alis'
           ELSE NULL
         END AS eslesme,
         kal.alis_fiyati AS kaynak_alis_fiyati,
         kal.adet AS kaynak_adet,
         kal.mf AS kaynak_mf,
         t.firma_adi AS tedarikci_adi
       FROM adaylar a
       LEFT JOIN kendi_kabul kk
         ON kk.parti_id = a.parti_id
        AND kk.ilac_id = a.ilac_id
       LEFT JOIN parti_eslesme pe
         ON pe.ilac_id = a.ilac_id
        AND pe.parti_no = a.parti_no
       LEFT JOIN son_alis sa
         ON sa.ilac_id = a.ilac_id
       LEFT JOIN mal_kabul_kalemleri kal
         ON kal.id = COALESCE(kk.kalem_id, pe.kalem_id, sa.kalem_id)
       LEFT JOIN tedarikciler t
         ON t.id = CASE
           WHEN kk.parti_id IS NOT NULL THEN kk.tedarikci_id
           WHEN pe.ilac_id IS NOT NULL THEN pe.tedarikci_id
           WHEN sa.ilac_id IS NOT NULL THEN sa.tedarikci_id
           ELSE NULL
         END
       ORDER BY (a.skt IS NULL), a.skt, a.ad`
    )
    .all(subeId, sinir, JSON.stringify(cagrilan), subeId, subeId);
}

function depoIadeListesi(baglanti, { subeId, sinir, gun, bugun, cagrilan = [] }) {
  const y2 = (n) => Math.round(n * 100) / 100;
  // cagrilan: geri çağrılan partilerin kimlikleri; miadı uzak olsa da depoya iade edilebilir
  const partiler = iadeAdaylari(baglanti, subeId, sinir, cagrilan);
  const gruplar = new Map();
  const bugunMs = new Date(bugun + 'T00:00:00Z').getTime();
  for (const p of partiler) {
    const anahtar = p.tedarikci_id || 0;
    if (!gruplar.has(anahtar)) {
      gruplar.set(anahtar, {
        tedarikci_id: p.tedarikci_id,
        tedarikci_adi: p.tedarikci_adi || 'Depo bilinmiyor',
        kalemler: [],
        toplam: 0
      });
    }
    const g = gruplar.get(anahtar);
    const birim = iadeBirimi({
      birim_maliyet: p.kaynak_birim_maliyet, alis_fiyati: p.kaynak_alis_fiyati, adet: p.kaynak_adet, mf: p.kaynak_mf
    }) ?? y2(p.alis_fiyati ?? 0);
    const tutar = y2(birim * p.miktar);
    const kalan = p.skt ? Math.round((new Date(p.skt + 'T00:00:00Z').getTime() - bugunMs) / 86400000) : null;
    g.kalemler.push({
      parti_id: p.parti_id,
      ilac_id: p.ilac_id,
      parti_no: p.parti_no,
      skt: p.skt,
      miktar: p.miktar,
      ad: p.ad,
      barkod: p.barkod,
      alis_fiyati: p.alis_fiyati,
      birim_maliyet: y2(birim),
      tutar,
      kalan_gun: kalan,
      gecti: kalan !== null && kalan < 0,
      geri_cagirma: cagrilan.includes(p.parti_id),
      eslesme: p.eslesme
    });
    g.toplam = y2(g.toplam + tutar);
  }
  return { gun, gruplar: [...gruplar.values()].sort((a, b2) => (a.tedarikci_id ? 0 : 1) - (b2.tedarikci_id ? 0 : 1) || b2.toplam - a.toplam) };
}

module.exports = { bitisTahminleri, iadeBirimi, iadeAdaylari, depoIadeListesi };
