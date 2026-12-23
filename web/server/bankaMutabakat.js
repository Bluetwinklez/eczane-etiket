// Banka mutabakati: ekstre hareketi icin programdaki karsilik adaylari ve otomatik eslestirme.
// Giris: POS gunu (kart tahsilati, komisyon payi kesilmis olabilir), ozel sigorta tahsilati, veresiye havalesi, alinan cek/senet.
// Cikis: tedarikci odemesi (havale), gider, verilen cek/senet.
const { db } = require('./db');
const { gecerliTahsilat, devirOdemesiDegil } = require('./cari');

const y2 = (n) => Math.round(n * 100) / 100;
const PENCERE = 5; // gun
const KOMISYON_EN_FAZLA = 0.05; // POS'ta bankanin kestigi en yuksek oran
const TIPLER = { pos: 'POS günü', sgk_odeme: 'SGK ödemesi', sigorta_tahsilat: 'Özel sigorta ödemesi', veresiye_havale: 'Veresiye havalesi', cek_senet: 'Çek/senet', tedarikci_odeme: 'Tedarikçi ödemesi', gider: 'Gider' };

function gunEkle(gun, n) {
  const d = new Date(gun + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const gunFarki = (a, b) => Math.round((new Date(a + 'T00:00:00Z') - new Date(b + 'T00:00:00Z')) / 86400000);

// Geri alinmis (ters kaydi acilmis) tedarikci odemesi artik yok sayilir; t: hareket tablosunun takma adi
const tersKayitsiz = (t) => `${t}.ters_odeme_id IS NULL AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri x WHERE x.ters_odeme_id = ${t}.id OR x.ters_hareket_id = ${t}.id)`;

// Karsiligi silinen, geri alinan ya da tutari degisen eslesmeleri "bekliyor" yapar. zorla: kayit durdugu halde
// geri alinan islem (cek portfoye donerse) icin [tip, ref]. Kayit silen/geri alan yollar ayni islemin icinde cagirir;
// banka ekrani acilinca da eskiden sahipsiz kalmis eslesmeler onarilir.
function kopuklariCoz(subeId, zorla = []) {
  const var_ = (tablo, ek) => `EXISTS (SELECT 1 FROM ${tablo} k WHERE k.id = CAST(h.eslesme_ref AS INTEGER) AND k.sube_id = h.sube_id AND ABS(k.tutar - ABS(h.tutar)) < 0.005${ek})`;
  return db.prepare(`UPDATE banka_hareketleri AS h SET durum = 'bekliyor', eslesme_tip = NULL, eslesme_ref = NULL,
      eslesme_notu = substr('Eşleşen kayıt silindi, geri alındı ya da değişti; yeniden eşleştirin. Önceki: ' || COALESCE(h.eslesme_notu, '-'), 1, 200)
    WHERE h.sube_id = ? AND h.durum = 'eslesti' AND (
      (h.eslesme_tip = 'gider' AND NOT ${var_('giderler', '')})
      OR (h.eslesme_tip = 'sigorta_tahsilat' AND NOT ${var_('sigorta_tahsilatlari', '')})
      OR (h.eslesme_tip = 'veresiye_havale' AND COALESCE(ABS(h.tutar - (SELECT SUM(k.tutar) FROM cari_hareketler k
        WHERE (k.id = CAST(h.eslesme_ref AS INTEGER) OR k.toplu_tahsilat_no = CAST(h.eslesme_ref AS INTEGER))
          AND k.sube_id = h.sube_id AND k.odeme_tipi = 'havale' AND ${gecerliTahsilat('k')})) >= 0.005, 1))
      OR (h.eslesme_tip = 'cek_senet' AND NOT ${var_('cek_senetler', " AND k.yon = CASE WHEN h.tutar > 0 THEN 'alinan' ELSE 'verilen' END AND k.durum IN ('portfoyde', CASE WHEN h.tutar > 0 THEN 'tahsil_edildi' ELSE 'odendi' END)")})
      OR (h.eslesme_tip = 'tedarikci_odeme' AND NOT ${var_('tedarikci_hareketleri', ` AND k.tip = 'odeme' AND ${tersKayitsiz('k')}`)})
      OR (h.eslesme_tip = ? AND h.eslesme_ref = ?)
    )`).run(subeId, zorla[0] ?? null, zorla[1] == null ? null : String(zorla[1])).changes;
}

// POS: bankaya geçen tutar günün net kartına eşit ya da en çok komisyon kadar eksiktir
const posUyar = (tutar, kart) => kart > 0 && (Math.abs(tutar - kart) < 0.01 || (tutar < kart && tutar >= kart * (1 - KOMISYON_EN_FAZLA)));

// Kart tahsilatı geri alınınca günün kart toplamı değişir; artık uymayan POS eşleşmesi "bekliyor" olur
function posKopuguCoz(subeId, gun) {
  const { kasaHesapla } = require('./routes/muhasebe');
  const kart = kasaHesapla(subeId, gun, gun)[0]?.kart || 0;
  const eslesen = db.prepare("SELECT tutar FROM banka_hareketleri WHERE sube_id = ? AND durum = 'eslesti' AND eslesme_tip = 'pos' AND eslesme_ref = ?").get(subeId, gun);
  return eslesen && !posUyar(eslesen.tutar, kart) ? kopuklariCoz(subeId, ['pos', gun]) : 0;
}

function kullanilanlar(subeId, haricId) {
  return new Set(
    db.prepare("SELECT eslesme_tip || ':' || eslesme_ref AS k FROM banka_hareketleri WHERE sube_id = ? AND durum = 'eslesti' AND id != ?").all(subeId, haricId || 0).map((r) => r.k)
  );
}

// Hareketle aynı tutarda, yakın tarihli, geri alınmamış tedarikçi ödemeleri
function tedarikciOdemeleri(subeId, h, sekil) {
  const { sqlYerelGun } = require('./zaman');
  const gunTed = `COALESCE(h.belge_tarihi, ${sqlYerelGun('h.tarih')})`;
  return db.prepare(`SELECT h.id, ${gunTed} AS g, h.tutar, t.firma_adi, h.belge_no, h.odeme_sekli FROM tedarikci_hareketleri h JOIN tedarikciler t ON t.id = h.tedarikci_id
    WHERE h.sube_id = ? AND h.tip = 'odeme' AND COALESCE(h.odeme_sekli, 'havale') ${sekil} AND ${gunTed} BETWEEN ? AND ? AND ABS(h.tutar - ?) < 0.005 AND ${tersKayitsiz('h')} AND ${devirOdemesiDegil('h')}`)
    .all(subeId, gunEkle(h.tarih, -PENCERE), gunEkle(h.tarih, PENCERE), Math.abs(h.tutar));
}

function adaylar(subeId, h) {
  const bas = gunEkle(h.tarih, -PENCERE);
  const bit = gunEkle(h.tarih, PENCERE);
  const tutar = Math.abs(h.tutar);
  const liste = [];
  // not: eşleşme notunda kalacak metin (kişi adı anonimleştirmeden sonra notta kalmasın diye ayrı verilebilir)
  const ekle = (tip, ref, tarih, t, aciklama, not = aciklama) => {
    const fark = y2(tutar - t);
    liste.push({ tip, tip_adi: TIPLER[tip], ref: String(ref), tarih, tutar: y2(t), aciklama, not, fark, kesin: Math.abs(fark) < 0.01 });
  };
  const esit = 'ABS(tutar - ?) < 0.005';
  if (h.tutar > 0) {
    // POS: gunun net kart tahsilati; banka komisyonu kesip yatirmis olabilir
    const { kasaHesapla } = require('./routes/muhasebe');
    for (const g of kasaHesapla(subeId, bas, h.tarih)) {
      if (posUyar(tutar, g.kart)) ekle('pos', g.tarih, g.tarih, g.kart, 'Kart tahsilatı (satış, tahsilat, iade dahil)');
    }
    for (const r of db.prepare(`SELECT t.id, t.tarih, t.tutar, k.ad FROM sigorta_tahsilatlari t JOIN sigorta_kurumlari k ON k.id = t.kurum_id WHERE t.sube_id = ? AND t.tarih BETWEEN ? AND ? AND ${esit.replace('tutar', 't.tutar')}`).all(subeId, bas, bit, tutar)) {
      ekle('sigorta_tahsilat', r.id, r.tarih, r.tutar, r.ad);
    }
    const { sqlYerelGun } = require('./zaman');
    for (const r of db.prepare(`SELECT COALESCE(c.toplu_tahsilat_no, c.id) AS ref, MIN(${sqlYerelGun('c.tarih')}) AS g, SUM(c.tutar) AS t, COUNT(*) AS n, MIN(m.ad_soyad) AS ad
        FROM cari_hareketler c JOIN musteriler m ON m.id = c.musteri_id WHERE c.sube_id = ? AND c.odeme_tipi = 'havale' AND ${gecerliTahsilat('c')}
          AND ${sqlYerelGun('c.tarih')} BETWEEN ? AND ? GROUP BY ref HAVING ABS(SUM(c.tutar) - ?) < 0.005`).all(subeId, bas, bit, tutar)) {
      ekle('veresiye_havale', r.ref, r.g, r.t, r.n > 1 ? `${r.ad} ve ${r.n - 1} kişi (ortak hesap)` : r.ad, `Hesap hareketi #${r.ref}`);
    }
    for (const r of require('./sgkAlacak').bankaAdaylari(subeId, bas, bit, tutar)) ekle('sgk_odeme', r.id, r.tarih, r.tutar_kurus / 100, r.metin);
    for (const r of db.prepare(`SELECT id, COALESCE(durum_tarihi, vade_tarihi) AS g, tutar, taraf, tur FROM cek_senetler WHERE sube_id = ? AND yon = 'alinan' AND durum IN ('portfoyde', 'tahsil_edildi') AND substr(COALESCE(durum_tarihi, vade_tarihi), 1, 10) BETWEEN ? AND ? AND ${esit}`).all(subeId, bas, bit, tutar)) {
      ekle('cek_senet', r.id, r.g.slice(0, 10), r.tutar, `${r.tur === 'cek' ? 'Çek' : 'Senet'} · ${r.taraf}`);
    }
  } else {
    for (const r of tedarikciOdemeleri(subeId, h, "IN ('havale', 'eft', 'kredi_karti')")) {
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

// Yeni kayıt açılmadan önce gösterilen olası tekrarlar: eşleştirilebilen adaylar ve bankadan ödenmiş görünmediği için
// eşleştirilemeyen (nakit, çek, senet, diğer) tedarikçi ödemeleri. Çek/senet kaydından gelen ödeme zaten aday listesindedir.
const SEKIL_ADI = { nakit: 'nakit', cek: 'çek', senet: 'senet', diger: 'diğer' };
function benzerler(subeId, h) {
  const baska = tedarikciOdemeleri(subeId, h, "IN ('nakit', 'cek', 'senet', 'diger') AND h.cek_senet_id IS NULL");
  return [
    ...adaylar(subeId, h).map((a) => ({ ...a, eslesebilir: true })),
    ...baska.map((r) => ({ tip: 'tedarikci_odeme', tip_adi: TIPLER.tedarikci_odeme, ref: String(r.id), tarih: r.g, tutar: y2(r.tutar),
      aciklama: `${r.firma_adi} · ${SEKIL_ADI[r.odeme_sekli]} olarak girilmiş`, eslesebilir: false }))
  ];
}

// Bekleyen hareketi adayla kapatır; hareket bu arada kapatılmışsa hiçbir şey yazmaz ve false döner
function eslesmeYaz(hareketId, aday, kullaniciId) {
  const not = `${aday.tip_adi} · ${aday.not || ''}${aday.fark ? ` · fark ${aday.fark.toFixed(2)} TL` : ''}`.slice(0, 200);
  return db.prepare("UPDATE banka_hareketleri SET durum = 'eslesti', eslesme_tip = ?, eslesme_ref = ?, eslesme_notu = ?, kullanici_id = ? WHERE id = ? AND durum = 'bekliyor'")
    .run(aday.tip, aday.ref, not, kullaniciId, hareketId).changes === 1;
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
    n += yaz.run(kesin[0].tip, kesin[0].ref, `Otomatik: ${kesin[0].tip_adi} · ${kesin[0].not || ''}`.slice(0, 200), kullaniciId, h.id).changes;
  }
  return n;
}

module.exports = { adaylar, benzerler, eslesmeYaz, tersKayitsiz, otomatikEslestir, kopuklariCoz, posKopuguCoz, TIPLER };
