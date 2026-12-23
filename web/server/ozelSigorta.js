// Anlasmali ozel/tamamlayici sigorta: kurum payi satista alacak olarak yazilir, iadede orantili duser,
// kurumdan gelen odeme (tahsilat) alacagi kapatir.
const { iptalsizSatis, iptalsizIade } = require('./satisIptali');
const { db } = require('./db');
const { gunEkle } = require('./odemeSekli');
const { yerelGun, sqlYerelGun } = require('./zaman');

const y2 = (n) => Math.round(n * 100) / 100;
const kurus = (n) => Math.round((Number(n) || 0) * 100);
// Yaslandirma dilimleri: [en cok gecikme gunu, ad]
const DILIMLER = [[0, 'gelmemis'], [30, 'g1_30'], [60, 'g31_60'], [90, 'g61_90'], [Infinity, 'g90']];

// Kurumun vade durumu okuma aninda hesaplanir, saklanmaz: tahsilat en eski satistan baslayarak dagitilir.
// satislar eskiden yeniye sirali olmali. Iptal edilen satisa yazilmis (satista karsiligi olmayan) iade de dagitilir;
// boylece acik kalanlar - fazla odeme her zaman kurum alacagina esittir.
function vadeHesapla(satislar, iadeToplam, tahsilatToplam, vadeGun, durumlar) {
  const bugun = yerelGun();
  const vadeli = vadeGun != null;
  const dilimler = Object.fromEntries(DILIMLER.map(([, ad]) => [ad, 0]));
  const borclar = satislar.map((s) => ({ ...s, borc: kurus(s.t) - Math.min(kurus(s.t), kurus(s.iade)) }));
  let havuz = kurus(tahsilatToplam) + kurus(iadeToplam) - borclar.reduce((t, s) => t + kurus(s.t) - s.borc, 0);
  let geciken = 0;
  let enEski = null;
  for (const s of borclar) {
    const odenen = Math.max(0, Math.min(s.borc, havuz));
    havuz -= odenen;
    const kalan = s.borc - odenen;
    const vade = vadeli ? gunEkle(s.gun, vadeGun) : null;
    durumlar.set(s.id, { vade_tarihi: vade, durum: !s.borc ? 'yok' : !kalan ? 'odendi' : odenen ? 'kismen' : 'acik' });
    if (!kalan) continue;
    enEski ??= { satis_id: s.id, gun: s.gun, provizyon: s.provizyon, vade_tarihi: vade, kalan: kalan / 100 };
    if (!vadeli) continue;
    const gecikme = (Date.parse(bugun) - Date.parse(vade)) / 86400000;
    dilimler[DILIMLER.find(([ust]) => gecikme <= ust)[1]] += kalan;
    if (gecikme > 0) geciken += kalan;
  }
  return {
    geciken: vadeli ? geciken / 100 : null,
    yaslandirma: vadeli ? Object.fromEntries(Object.entries(dilimler).map(([ad, k]) => [ad, k / 100])) : null,
    en_eski: enEski,
    fazla_odeme: Math.max(0, havuz) / 100
  };
}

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
// durumlar verilirse (Map) her satisin vadesi ve odeme durumu da yazilir: satis_id -> { vade_tarihi, durum }
function alacaklar(subeId, durumlar = new Map()) {
  const kurumlar = db.prepare('SELECT * FROM sigorta_kurumlari WHERE sube_id = ? ORDER BY aktif DESC, ad').all(subeId);
  const satis = db
    .prepare(`SELECT s.id, s.sigorta_kurum_id AS k, ${sqlYerelGun('s.tarih')} AS gun, s.sigorta_provizyon AS provizyon, s.sigorta_tutari AS t,
                     COALESCE((SELECT SUM(i.sigorta_tutari) FROM iadeler i WHERE i.satis_id = s.id AND i.sube_id = s.sube_id AND ${iptalsizIade('i')}), 0) AS iade
              FROM satislar s WHERE s.sube_id = ? AND ${iptalsizSatis('s')} AND s.sigorta_tutari > 0 ORDER BY gun, s.tarih, s.id`)
    .all(subeId);
  const iade = db
    .prepare(`SELECT s.sigorta_kurum_id AS k, COALESCE(SUM(i.sigorta_tutari), 0) AS t FROM iadeler i JOIN satislar s ON s.id = i.satis_id
              WHERE i.sube_id = ? AND ${iptalsizIade('i')} AND i.sigorta_tutari > 0 GROUP BY s.sigorta_kurum_id`)
    .all(subeId);
  const tahsil = db.prepare('SELECT kurum_id AS k, COALESCE(SUM(tutar), 0) AS t FROM sigorta_tahsilatlari WHERE sube_id = ? GROUP BY kurum_id').all(subeId);
  const harita = (liste) => Object.fromEntries(liste.map((r) => [r.k, r]));
  const S = Map.groupBy(satis, (r) => r.k);
  const I = harita(iade);
  const T = harita(tahsil);
  return kurumlar.map((k) => {
    const satislar = S.get(k.id) || [];
    const satisT = satislar.reduce((t, r) => t + r.t, 0);
    const iadeT = I[k.id]?.t || 0;
    const tahsilT = T[k.id]?.t || 0;
    return {
      ...k,
      satis_adedi: satislar.length,
      kurum_payi: y2(satisT),
      iade: y2(iadeT),
      tahsilat: y2(tahsilT),
      alacak: y2(satisT - iadeT - tahsilT),
      ...vadeHesapla(satislar, iadeT, tahsilT, k.odeme_vadesi_gun, durumlar)
    };
  });
}

module.exports = { kurumGetir, iadePayi, alacaklar };
