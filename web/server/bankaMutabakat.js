// Banka mutabakati: ekstre hareketi icin programdaki karsilik adaylari ve otomatik eslestirme.
// Giris: POS gunu (kart tahsilati, komisyon payi kesilmis olabilir), ozel sigorta tahsilati, alinan cek/senet.
// Cikis: tedarikci odemesi (havale), gider, verilen cek/senet.
const { db } = require('./db');

const y2 = (n) => Math.round(n * 100) / 100;
const PENCERE = 5; // gun
const KOMISYON_EN_FAZLA = 0.05; // POS'ta bankanin kestigi en yuksek oran
const TIPLER = { pos: 'POS günü', sgk_odeme: 'SGK ödemesi', sigorta_tahsilat: 'Özel sigorta ödemesi', cek_senet: 'Çek/senet', tedarikci_odeme: 'Tedarikçi ödemesi', gider: 'Gider' };

function gunEkle(gun, n) {
  const d = new Date(gun + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const gunFarki = (a, b) => Math.round((new Date(a + 'T00:00:00Z') - new Date(b + 'T00:00:00Z')) / 86400000);

function kullanilanlar(subeId, haricId) {
  return new Set(
    db.prepare("SELECT eslesme_tip || ':' || eslesme_ref AS k FROM banka_hareketleri WHERE sube_id = ? AND durum = 'eslesti' AND id != ?").all(subeId, haricId || 0).map((r) => r.k)
  );
}

function adaylar(subeId, h) {
  const bas = gunEkle(h.tarih, -PENCERE);
  const bit = gunEkle(h.tarih, PENCERE);
  const tutar = Math.abs(h.tutar);
  const liste = [];
  const ekle = (tip, ref, tarih, t, aciklama) => {
    const fark = y2(tutar - t);
    liste.push({ tip, tip_adi: TIPLER[tip], ref: String(ref), tarih, tutar: y2(t), aciklama, fark, kesin: Math.abs(fark) < 0.01 });
  };
  const esit = 'ABS(tutar - ?) < 0.005';
  if (h.tutar > 0) {
    // POS: gunun net kart tahsilati; banka komisyonu kesip yatirmis olabilir
    const { kasaHesapla } = require('./routes/muhasebe');
    for (const g of kasaHesapla(subeId, bas, h.tarih)) {
      if (!(g.kart > 0)) continue;
      if (Math.abs(tutar - g.kart) < 0.01 || (tutar < g.kart && tutar >= g.kart * (1 - KOMISYON_EN_FAZLA))) ekle('pos', g.tarih, g.tarih, g.kart, 'Kart tahsilatı (satış, tahsilat, iade dahil)');
    }
    for (const r of db.prepare(`SELECT t.id, t.tarih, t.tutar, k.ad FROM sigorta_tahsilatlari t JOIN sigorta_kurumlari k ON k.id = t.kurum_id WHERE t.sube_id = ? AND t.tarih BETWEEN ? AND ? AND ${esit.replace('tutar', 't.tutar')}`).all(subeId, bas, bit, tutar)) {
      ekle('sigorta_tahsilat', r.id, r.tarih, r.tutar, r.ad);
    }
    for (const r of require('./sgkAlacak').bankaAdaylari(subeId, bas, bit, tutar)) ekle('sgk_odeme', r.id, r.tarih, r.tutar_kurus / 100, r.metin);
    for (const r of db.prepare(`SELECT id, COALESCE(durum_tarihi, vade_tarihi) AS g, tutar, taraf, tur FROM cek_senetler WHERE sube_id = ? AND yon = 'alinan' AND durum IN ('portfoyde', 'tahsil_edildi') AND substr(COALESCE(durum_tarihi, vade_tarihi), 1, 10) BETWEEN ? AND ? AND ${esit}`).all(subeId, bas, bit, tutar)) {
      ekle('cek_senet', r.id, r.g.slice(0, 10), r.tutar, `${r.tur === 'cek' ? 'Çek' : 'Senet'} · ${r.taraf}`);
    }
  } else {
    const { sqlYerelGun } = require('./zaman');
    const gunTed = `COALESCE(h.belge_tarihi, ${sqlYerelGun('h.tarih')})`;
    for (const r of db.prepare(`SELECT h.id, ${gunTed} AS g, h.tutar, t.firma_adi, h.belge_no FROM tedarikci_hareketleri h JOIN tedarikciler t ON t.id = h.tedarikci_id
        WHERE h.sube_id = ? AND h.tip = 'odeme' AND COALESCE(h.odeme_sekli, 'havale') IN ('havale', 'kredi_karti') AND ${gunTed} BETWEEN ? AND ? AND ABS(h.tutar - ?) < 0.005`).all(subeId, bas, bit, tutar)) {
      ekle('tedarikci_odeme', r.id, r.g, r.tutar, `${r.firma_adi}${r.belge_no ? ' · ' + r.belge_no : ''}`);
    }
    for (const r of db.prepare(`SELECT id, tarih, tutar, kategori, aciklama FROM giderler WHERE sube_id = ? AND substr(tarih, 1, 10) BETWEEN ? AND ? AND ${esit}`).all(subeId, bas, bit, tutar)) {
      ekle('gider', r.id, r.tarih.slice(0, 10), r.tutar, `${r.kategori}${r.aciklama ? ' · ' + r.aciklama : ''}`);
    }
    for (const r of db.prepare(`SELECT id, COALESCE(durum_tarihi, vade_tarihi) AS g, tutar, taraf, tur FROM cek_senetler WHERE sube_id = ? AND yon = 'verilen' AND durum IN ('portfoyde', 'odendi') AND substr(COALESCE(durum_tarihi, vade_tarihi), 1, 10) BETWEEN ? AND ? AND ${esit}`).all(subeId, bas, bit, tutar)) {
      ekle('cek_senet', r.id, r.g.slice(0, 10), r.tutar, `${r.tur === 'cek' ? 'Çek' : 'Senet'} · ${r.taraf}`);
    }
  }
  const dolu = kullanilanlar(subeId, h.id);
  return liste
    .filter((a) => !dolu.has(`${a.tip}:${a.ref}`))
    .sort((a, b) => Number(b.kesin) - Number(a.kesin) || Math.abs(gunFarki(a.tarih, h.tarih)) - Math.abs(gunFarki(b.tarih, h.tarih)));
}

// Yalnizca tek kesin adayi olan hareketler eslestirilir; ayni kayit iki harekete verilmez
function otomatikEslestir(subeId, hesapId, kullaniciId) {
  const bekleyen = db.prepare("SELECT * FROM banka_hareketleri WHERE sube_id = ? AND hesap_id = ? AND durum = 'bekliyor' ORDER BY tarih, id").all(subeId, hesapId);
  const oneriler = bekleyen.map((h) => ({ h, kesin: adaylar(subeId, h).filter((a) => a.kesin) }));
  const sayac = new Map();
  for (const o of oneriler) for (const a of o.kesin) sayac.set(`${a.tip}:${a.ref}`, (sayac.get(`${a.tip}:${a.ref}`) || 0) + 1);
  const yaz = db.prepare("UPDATE banka_hareketleri SET durum = 'eslesti', eslesme_tip = ?, eslesme_ref = ?, eslesme_notu = ?, kullanici_id = ? WHERE id = ? AND durum = 'bekliyor'");
  let n = 0;
  for (const { h, kesin } of oneriler) {
    if (kesin.length !== 1 || sayac.get(`${kesin[0].tip}:${kesin[0].ref}`) !== 1) continue;
    n += yaz.run(kesin[0].tip, kesin[0].ref, `Otomatik: ${kesin[0].tip_adi} · ${kesin[0].aciklama || ''}`.slice(0, 200), kullaniciId, h.id).changes;
  }
  return n;
}

module.exports = { adaylar, otomatikEslestir, TIPLER };
