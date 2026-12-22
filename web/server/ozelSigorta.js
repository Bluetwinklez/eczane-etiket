// Anlasmali ozel/tamamlayici sigorta: kurum payi satista alacak olarak yazilir, iadede orantili duser,
// kurumdan gelen odeme (tahsilat) alacagi kapatir.
const { iptalsizSatis, iptalsizIade } = require('./satisIptali');
const { db } = require('./db');

const y2 = (n) => Math.round(n * 100) / 100;

function kurumGetir(subeId, id) {
  return db.prepare('SELECT * FROM sigorta_kurumlari WHERE id = ? AND sube_id = ?').get(id, subeId) || null;
}

// Iadede kurum payi: satistaki kurum orani kadar, onceki iadelerle birlikte birikimli hesaplanir
function iadePayi(satis, iadeToplam) {
  if (!(satis.sigorta_tutari > 0) || !(satis.toplam_tutar > 0)) return 0;
  const onceki = db.prepare('SELECT COALESCE(SUM(toplam_tutar), 0) AS t, COALESCE(SUM(sigorta_tutari), 0) AS s FROM iadeler WHERE satis_id = ?').get(satis.id);
  const oran = satis.sigorta_tutari / satis.toplam_tutar;
  const hedef = Math.min(satis.sigorta_tutari, y2((onceki.t + iadeToplam) * oran));
  return Math.max(0, y2(hedef - onceki.s));
}

// Kurum bazinda alacak: satislardaki kurum payi - iadelerdeki kurum payi - tahsilatlar
function alacaklar(subeId) {
  const kurumlar = db.prepare('SELECT * FROM sigorta_kurumlari WHERE sube_id = ? ORDER BY aktif DESC, ad').all(subeId);
  const satis = db
    .prepare(`SELECT sigorta_kurum_id AS k, COUNT(*) AS n, COALESCE(SUM(sigorta_tutari), 0) AS t, MIN(tarih) AS ilk
              FROM satislar WHERE sube_id = ? AND ${iptalsizSatis()} AND sigorta_tutari > 0 GROUP BY sigorta_kurum_id`)
    .all(subeId);
  const iade = db
    .prepare(`SELECT s.sigorta_kurum_id AS k, COALESCE(SUM(i.sigorta_tutari), 0) AS t FROM iadeler i JOIN satislar s ON s.id = i.satis_id
              WHERE i.sube_id = ? AND ${iptalsizIade('i')} AND i.sigorta_tutari > 0 GROUP BY s.sigorta_kurum_id`)
    .all(subeId);
  const tahsil = db.prepare('SELECT kurum_id AS k, COALESCE(SUM(tutar), 0) AS t FROM sigorta_tahsilatlari WHERE sube_id = ? GROUP BY kurum_id').all(subeId);
  const harita = (liste) => Object.fromEntries(liste.map((r) => [r.k, r]));
  const S = harita(satis);
  const I = harita(iade);
  const T = harita(tahsil);
  return kurumlar.map((k) => {
    const satisT = S[k.id]?.t || 0;
    const iadeT = I[k.id]?.t || 0;
    const tahsilT = T[k.id]?.t || 0;
    return {
      ...k,
      satis_adedi: S[k.id]?.n || 0,
      kurum_payi: y2(satisT),
      iade: y2(iadeT),
      tahsilat: y2(tahsilT),
      alacak: y2(satisT - iadeT - tahsilT)
    };
  });
}

module.exports = { kurumGetir, iadePayi, alacaklar };
