// Asistanın yalnız bu bilgisayarda gösterdiği şube toplamları: iade, iptal, ödeme türü, kasa, stok değeri, veresiye alacağı.
// Rakamlar raporlarla aynı koşullardan gelir. Sonuçlarda kişi, reçete ya da belge bilgisi yoktur; bu araçlar SOHBET_ARACLARI
// listesinde değildir ve dış hizmete verilmez (pencere.js geçmişten de ayıklar).
const { db } = require('../db');
const { iptalsizSatis, iptalsizIade } = require('../satisIptali');
const { ciroKalemleri } = require('../netCiro');
const { veresiyeAlacagi } = require('../cari');
const { yerelGun, sqlDizinliYerelGunAraligi } = require('../zaman');
const kasa = require('../routes/kasaKapanislari');

const yuvarla = (n) => Math.round((Number(n) || 0) * 100) / 100;
function gunler({ gun, geri = 0 }) {
  const bit = yerelGun(-geri);
  const bas = yerelGun(1 - gun - geri);
  return { bas, bit, params: [bas, bit, bas, bit] };
}
// Kör kasa kapanışında kasiyer, sayımdan önce kasayı hesaplatacak tutarları hiçbir ekranda görmez.
const korsa = (islev) => (user, girdi) => (kasa.korKasaMi(user) ? { kor: true } : islev(user, girdi));

const iadeOzeti = korsa((user, girdi) => {
  const { params } = gunler(girdi);
  const kosul = `${iptalsizIade('i')} AND i.sube_id = ? AND ${sqlDizinliYerelGunAraligi('i.tarih')}`;
  const { adet, tutar } = db.prepare(`SELECT COUNT(*) AS adet, SUM(i.toplam_tutar) AS tutar FROM iadeler i WHERE ${kosul}`).get(user.sube_id, ...params);
  const { kutu } = db.prepare(`SELECT COALESCE(SUM(ik.adet), 0) AS kutu FROM iade_kalemleri ik JOIN iadeler i ON i.id = ik.iade_id WHERE ${kosul}`).get(user.sube_id, ...params);
  return { adet, tutar: yuvarla(tutar), kutu };
});

// Kasa özetiyle aynı: satışın gününe göre (satış yalnız aynı gün iptal edilebilir).
const iptalOzeti = korsa((user, girdi) => {
  const { adet, tutar } = db.prepare(`SELECT COUNT(*) AS adet, SUM(toplam_tutar) AS tutar FROM satislar
    WHERE iptal_tarihi IS NOT NULL AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}`).get(user.sube_id, ...gunler(girdi).params);
  return { adet, tutar: yuvarla(tutar) };
});

// Bölünmüş ödeme nakit ve karta dağıtılır; hediye çeki ve sigorta payı ayrı satırdır. Satış tutarıdır, iadeler
// düşülmez (hangi ödemenin geri verildiği pos ve kasa rakamındadır): yanıt bunu yazar.
const odemeDagilimi = korsa((user, girdi) => {
  const { bit, params } = gunler(girdi);
  const toplam = new Map();
  const ekle = (odeme, adet, tutar) => {
    const t = toplam.get(odeme) ?? { odeme, adet: 0, tutar: 0 };
    toplam.set(odeme, { odeme, adet: t.adet + adet, tutar: t.tutar + (tutar || 0) });
  };
  for (const r of db.prepare(`SELECT odeme_tipi, COUNT(*) AS adet, SUM(COALESCE(hediye_ceki_tutari, 0)) AS cek, COUNT(NULLIF(hediye_ceki_tutari, 0)) AS cek_adet,
      SUM(COALESCE(sigorta_tutari, 0)) AS sigorta, COUNT(NULLIF(sigorta_tutari, 0)) AS sigorta_adet,
      SUM(toplam_tutar - COALESCE(hediye_ceki_tutari, 0) - COALESCE(sigorta_tutari, 0)) AS tutar
    FROM satislar WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} GROUP BY odeme_tipi`).all(user.sube_id, ...params)) {
    if (r.odeme_tipi !== 'karma') ekle(r.odeme_tipi, r.adet, r.tutar);
    ekle('hediye_ceki', r.cek_adet, r.cek);
    ekle('sigorta', r.sigorta_adet, r.sigorta);
  }
  for (const r of db.prepare(`SELECT so.odeme_tipi, COUNT(DISTINCT so.satis_id) AS adet, SUM(so.tutar) AS tutar FROM satis_odemeleri so JOIN satislar sa ON sa.id = so.satis_id
    WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND ${sqlDizinliYerelGunAraligi('sa.tarih')} GROUP BY so.odeme_tipi`).all(user.sube_id, ...params)) ekle(r.odeme_tipi, r.adet, r.tutar);
  return { satirlar: [...toplam.values()].map((t) => ({ ...t, tutar: yuvarla(t.tutar) })).filter((t) => t.tutar),
    // Tek günde kasa ekranındaki kart toplamı: kart tahsilatı ve hediye çeki satışı eklenmiş, kart iadesi düşülmüş.
    pos: girdi.gun === 1 ? kasa.gununOzeti(user.sube_id, bit).kart : null };
});

const kasaDurumu = (user, { geri = 0 }) => kasa.kasaDurumu(user, yerelGun(-geri));

// Alış fiyatı girilmemiş ürün değere girmez; adedi ayrıca döner ki yanıt eksik olduğunu söylesin.
function stokDegeri(user) {
  return { ...db.prepare(`SELECT ROUND(COALESCE(SUM(s.stok * i.alis_fiyati), 0), 2) AS alis, ROUND(COALESCE(SUM(s.stok * i.satis_fiyati), 0), 2) AS satis,
      COALESCE(SUM(s.stok), 0) AS kutu, COUNT(*) FILTER (WHERE s.stok > 0 AND COALESCE(i.alis_fiyati, 0) <= 0) AS fiyatsiz
    FROM ilac_stok s JOIN ilaclar i ON i.id = s.ilac_id WHERE s.sube_id = ?`).get(user.sube_id) };
}

const alacakToplami = (user) => ({ toplam: veresiyeAlacagi(user.sube_id) });

// Dönemde satılmış (hepsi iade edilmemiş) ürünler arasında; hiç satılmayanlar Stok Analizi ekranındadır.
function enAzSatanlar(user, girdi) {
  const donemde = (t) => `${t}.sube_id = ? AND ${sqlDizinliYerelGunAraligi(`${t}.tarih`)}`;
  const donem = [user.sube_id, ...gunler(girdi).params];
  const satirlar = db.prepare(`SELECT MAX(ilac_adi) AS ad, SUM(adet) AS adet, ROUND(SUM(ciro), 2) AS tutar, MIN(SUM(adet)) OVER () AS en_az
    FROM (${ciroKalemleri(donemde('sa'), donemde('i'))}) GROUP BY ilac_id HAVING SUM(adet) > 0 ORDER BY adet, tutar, ad`).all(...donem, ...donem);
  return { en_az: satirlar[0]?.en_az ?? null, esit: satirlar.filter((r) => r.adet === r.en_az).length,
    satirlar: satirlar.slice(0, 5).map(({ ad, adet, tutar }) => ({ ad, adet, tutar })) };
}

module.exports = { iadeOzeti, iptalOzeti, odemeDagilimi, kasaDurumu, stokDegeri, alacakToplami, enAzSatanlar };
