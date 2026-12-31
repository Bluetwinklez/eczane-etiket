// Etkileşim ekranı ile satış kaydının ortak denetimi: ekranda görünen uyarı ile satışı durduran uyarı aynı yerden gelir.
const { db } = require('./db');
const { iptalsizSatis } = require('./satisIptali');
const { etkilesimleriBul, alerjiKontrol, hastaUyarilari } = require('./etkilesim');

// Sepet ve (seçildiyse) müşterinin son 90 günlük alımları, sağlık notu, yaşı ve gebelik durumu
function etkilesimKontrol(ids, musteriId) {
  const getir = db.prepare(
    `SELECT i.id, i.ad, i.etken_madde, i.gebelik_uyari, i.min_yas, i.yasli_uyari, COALESCE(b.atc_kodu, t.atc_kodu) AS atc_kodu
     FROM ilaclar i LEFT JOIN ilac_bilgi b ON b.ilac_id = i.id LEFT JOIN titck_ilaclar t ON t.barkod = i.barkod WHERE i.id = ?`
  );
  const sepet = ids.map((id) => getir.get(id)).filter(Boolean).map((u) => ({ ...u, kaynak: 'sepet' }));

  let gecmis = [];
  let alerji = [];
  let hasta = [];
  if (musteriId) {
    gecmis = db
      .prepare(
        `SELECT DISTINCT i.id, i.ad, i.etken_madde
         FROM satis_kalemleri sk
         JOIN satislar sa ON sa.id = sk.satis_id
         JOIN ilaclar i ON i.id = sk.ilac_id
         WHERE sa.musteri_id = ? AND ${iptalsizSatis('sa')} AND sa.tarih >= datetime('now', '-90 days')`
      )
      .all(musteriId)
      .filter((u) => !ids.includes(u.id))
      .map((u) => ({ ...u, kaynak: 'gecmis' }));
    const musteri = db
      .prepare(
        `SELECT m.saglik_notu, m.dogum_tarihi, m.gebelik_durumu,
                (SELECT deger1 FROM musteri_olcumleri o WHERE o.musteri_id = m.id AND o.tip = 'kilo' ORDER BY o.tarih DESC, o.id DESC LIMIT 1) AS kilo
         FROM musteriler m WHERE m.id = ?`
      )
      .get(musteriId);
    alerji = alerjiKontrol(musteri && musteri.saglik_notu, sepet);
    hasta = hastaUyarilari(musteri, sepet);
  }

  const { etkilesimler, mukerrer } = etkilesimleriBul([...sepet, ...gecmis]);
  return { etkilesimler, mukerrer, alerji, hasta };
}

// Satışta onay isteyen uyarılar; yoksa null. Masaüstü satış ekranının onay sorduğu durumlarla aynıdır: ciddi etkileşim,
// sağlık notundaki alerji, ciddi hasta uyarısı. Orta ve hafif düzey satışı durdurmaz.
// Müşterisi seçilmemiş tek ürünlü sepette karşılaştırılacak bir şey yoktur, sorgu çalışmaz.
function ciddiUyarilar(ids, musteriId) {
  if (new Set(ids).size < 2 && !musteriId) return null;
  const sonuc = etkilesimKontrol(ids, musteriId);
  const ciddi = (liste) => liste.filter((x) => x.seviye === 'ciddi');
  const uyari = { etkilesimler: ciddi(sonuc.etkilesimler), alerji: sonuc.alerji, hasta: ciddi(sonuc.hasta) };
  if (!uyari.etkilesimler.length && !uyari.alerji.length && !uyari.hasta.length) return null;
  const urunler = [...new Set([
    ...uyari.etkilesimler.map((e) => `${e.urun_a} + ${e.urun_b}`), ...uyari.alerji.map((a) => a.urun), ...uyari.hasta.map((h) => h.urun)
  ])];
  return { uyari, urunMetni: urunler.slice(0, 3).join(', ') + (urunler.length > 3 ? ` ve ${urunler.length - 3} uyarı daha` : '') };
}

module.exports = { etkilesimKontrol, ciddiUyarilar };
