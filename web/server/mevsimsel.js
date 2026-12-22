// Mevsimsel stok tahmini: onumuzdeki N gunun talebi, son N gun satisi x gecen yilin ayni donemdeki artis carpani.
// Gecen yil verisi yoksa Turkiye icin sezon takvimi (ATC / kategori / ad anahtar kelimeleri) yol gosterir.
const { iptalsizSatis } = require('./satisIptali');
const { db } = require('./db');
const { sqlSaatFarki, yerelSimdi } = require('./zaman');
const { sadelestir } = require('./ilacBilgi');

// aylar: 1-12; carpan: takvimden varsayilan artis
const SEZONLAR = [
  { ad: 'Soğuk algınlığı ve grip', aylar: [11, 12, 1, 2], carpan: 1.6, atc: ['R05', 'R01', 'R02', 'N02BE', 'M01AE01', 'J01CA', 'J01CR', 'R06AX'], kelime: ['grip', 'nezle', 'oksuruk', 'boğaz', 'bogaz', 'pastil', 'burun spreyi', 'deniz suyu', 'c vitamini', 'cinko', 'çinko', 'ates', 'ateş'] },
  { ad: 'Bahar alerjisi', aylar: [3, 4, 5], carpan: 1.5, atc: ['R06A', 'R01AD', 'S01GX', 'R03'], kelime: ['alerji', 'antihistamin', 'göz damlası', 'goz damlasi'] },
  { ad: 'Güneş ve sinek mevsimi', aylar: [5, 6, 7, 8], carpan: 1.8, atc: ['D04', 'D02BA', 'P03'], kelime: ['güneş', 'gunes', 'spf', 'sinek', 'böcek', 'bocek', 'sivrisinek', 'after sun', 'yanık', 'yanik'] },
  { ad: 'Yaz ishali ve sıvı kaybı', aylar: [6, 7, 8], carpan: 1.4, atc: ['A07', 'A06AD'], kelime: ['ishal', 'oral rehidrasyon', 'probiyotik', 'elektrolit'] },
  { ad: 'Okul dönemi ve bağışıklık', aylar: [9, 10], carpan: 1.3, atc: ['A11', 'A12', 'B03'], kelime: ['vitamin', 'multivitamin', 'omega', 'balık yağı', 'balik yagi', 'bitlenme', 'bit şampuan', 'bit sampuan'] }
];

const sade = (m) => sadelestir(m || '');
const sezonKelimeleri = new Map(SEZONLAR.map((s) => [s, s.kelime.map(sade)]));

function urunSezonu(urun, sezonlar) {
  const atc = String(urun.atc_kodu || '').toUpperCase();
  const metin = sade(`${urun.ad} ${urun.kategori || ''} ${urun.derma_ana || ''} ${urun.derma_alt || ''}`);
  return sezonlar.find(
    (s) => (atc && s.atc.some((on) => atc.startsWith(on))) || sezonKelimeleri.get(s).some((k) => metin.includes(k))
  );
}

function sezonBul(urun, ay) {
  return urunSezonu(urun, SEZONLAR.filter((s) => s.aylar.includes(ay)));
}

const sinirla = (n, a, b) => Math.min(b, Math.max(a, n));

function mevsimselTahmin(subeId, { gun = 30, bugun = yerelSimdi() } = {}) {
  const fark = sqlSaatFarki();
  const t = (d) => d.toISOString().slice(0, 10);
  const gunEkle = (d, g) => new Date(d.getTime() + g * 86400000);
  // Pencereler bugunu de kapsar: sinir yarin 00:00
  const b = gunEkle(new Date(t(bugun) + 'T00:00:00Z'), 1);
  const pencereler = {
    son: [t(gunEkle(b, -gun)), t(b)],
    gy_onceki: [t(gunEkle(b, -365 - gun)), t(gunEkle(b, -365))],
    gy_sonraki: [t(gunEkle(b, -365)), t(gunEkle(b, -365 + gun))]
  };
  const satislar = new Map(db.prepare(
    `WITH yerel_satislar AS MATERIALIZED (
       SELECT id, date(tarih, ?2) AS gun FROM satislar WHERE sube_id = ?1 AND ${iptalsizSatis()}
     )
     SELECT sk.ilac_id,
            SUM(sk.adet) FILTER (WHERE sa.gun >= ?3 AND sa.gun < ?4) AS son,
            SUM(sk.adet) FILTER (WHERE sa.gun >= ?5 AND sa.gun < ?6) AS gy_onceki,
            SUM(sk.adet) FILTER (WHERE sa.gun >= ?6 AND sa.gun < ?7) AS gy_sonraki
     FROM yerel_satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id
     WHERE (sa.gun >= ?3 AND sa.gun < ?4) OR (sa.gun >= ?5 AND sa.gun < ?7)
     GROUP BY sk.ilac_id`
  ).all(subeId, fark, ...pencereler.son, ...pencereler.gy_onceki, pencereler.gy_sonraki[1])
    .map((r) => [r.ilac_id, r]));

  const urunler = db
    .prepare(
      `SELECT i.id, i.ad, i.kategori, i.urun_tipi, COALESCE(s.stok, 0) AS stok, COALESCE(bi.atc_kodu, t.atc_kodu) AS atc_kodu, bi.derma_ana, bi.derma_alt
       FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
       LEFT JOIN ilac_bilgi bi ON bi.ilac_id = i.id LEFT JOIN titck_ilaclar t ON t.barkod = i.barkod`
    )
    .all(subeId);

  // Tahmin, onumuzdeki donemin agirlikli ayina gore (pencerenin ortasi)
  const ay = gunEkle(b, Math.floor(gun / 2)).getUTCMonth() + 1;
  const sezonlar = SEZONLAR.filter((s) => s.aylar.includes(ay));
  const satirlar = [];
  for (const u of urunler) {
    const kayit = satislar.get(u.id);
    const son = kayit?.son || 0;
    const once = kayit?.gy_onceki || 0;
    const sonra = kayit?.gy_sonraki || 0;
    if (!son && (once + sonra < 5 || !sonra)) continue;
    const sezon = urunSezonu(u, sezonlar);
    let carpan = 1;
    let kaynak = null;
    if (once + sonra >= 5) {
      carpan = sinirla((sonra + 1) / (once + 1), 0.5, 3);
      kaynak = 'gecen_yil';
    } else if (sezon) {
      carpan = sezon.carpan;
      kaynak = 'takvim';
    }
    let tahmin = Math.round(son * carpan);
    if (!son && kaynak === 'gecen_yil') tahmin = sonra;
    const oneri = Math.max(0, tahmin - u.stok);
    if (!tahmin || (carpan < 1.15 && !oneri)) continue;
    satirlar.push({
      id: u.id, ad: u.ad, kategori: u.kategori, stok: u.stok, son_satis: son, gecen_yil_onceki: once, gecen_yil_sonraki: sonra,
      carpan: Math.round(carpan * 100) / 100, tahmin, oneri, kaynak, sezon: sezon ? sezon.ad : null
    });
  }
  satirlar.sort((a, b2) => b2.oneri - a.oneri || b2.carpan - a.carpan);

  // Kategori bazinda gecen yilin ayni donem degisimi
  const kategoriler = new Map();
  for (const u of urunler) {
    const k = u.kategori || 'Diğer';
    const kayit = satislar.get(u.id);
    const once = kayit?.gy_onceki || 0;
    const sonra = kayit?.gy_sonraki || 0;
    if (!once && !sonra) continue;
    const g = kategoriler.get(k) || { kategori: k, once: 0, sonra: 0 };
    g.once += once;
    g.sonra += sonra;
    kategoriler.set(k, g);
  }
  const kategoriListesi = [...kategoriler.values()]
    .filter((k) => k.once + k.sonra >= 5)
    .map((k) => ({ ...k, degisim: k.once ? Math.round(((k.sonra - k.once) / k.once) * 1000) / 10 : null }))
    .sort((a, b2) => (b2.degisim ?? 999) - (a.degisim ?? 999));

  return {
    gun,
    ay,
    pencereler,
    sezonlar: sezonlar.map((s) => s.ad),
    kategoriler: kategoriListesi,
    urunler: satirlar
  };
}

module.exports = { mevsimselTahmin, sezonBul, SEZONLAR };
