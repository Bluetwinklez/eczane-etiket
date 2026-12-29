// Hediye ceki: satilan cek musteriden onceden alinan paradir (ciro degil). Kasada odeme olarak kullanilir:
// satisin tutari ve cirosu degismez, yalnizca kasaya giren nakit/kart cekle odenen kadar az beklenir.
// Iadede cekle odenen pay secime gore cek ya da nakit olarak verilir (iadePayiniVer).
const crypto = require('crypto');
const { db } = require('./db');
const { yerelGun } = require('./zaman');

const y2 = (n) => Math.round(n * 100) / 100;
const KOD_HARFLERI = 'ABCDEFGHJKLMNPRSTUVYZ23456789'; // karisan harfler (O/0, I/1) yok

function kodUret() {
  for (let deneme = 0; deneme < 20; deneme++) {
    const bayt = crypto.randomBytes(8);
    const parca = Array.from(bayt, (b) => KOD_HARFLERI[b % KOD_HARFLERI.length]).join('');
    const kod = `HC-${parca.slice(0, 4)}-${parca.slice(4, 8)}`;
    if (!db.prepare('SELECT 1 FROM hediye_cekleri WHERE kod = ?').get(kod)) return kod;
  }
  throw new Error('Hediye çeki kodu üretilemedi');
}

const kodDuzelt = (kod) => String(kod || '').trim().toLocaleUpperCase('tr-TR').replace(/\s+/g, '');

// Kasada kullanilabilir mi? { cek } ya da { hata, kod }
function kullanilabilirCek(subeId, kod) {
  const cek = db.prepare('SELECT * FROM hediye_cekleri WHERE kod = ?').get(kodDuzelt(kod));
  if (!cek || cek.sube_id !== subeId) return { hata: 'Hediye çeki bulunamadı', kod: 404 };
  if (cek.durum !== 'aktif') return { hata: 'Hediye çeki iptal edilmiş', kod: 409 };
  if (cek.son_kullanma && cek.son_kullanma < yerelGun()) return { hata: `Hediye çekinin süresi ${cek.son_kullanma.split('-').reverse().join('.')} tarihinde doldu`, kod: 409 };
  if (!(cek.bakiye > 0)) return { hata: 'Hediye çekinin bakiyesi kalmadı', kod: 409 };
  return { cek };
}

// Iade ekraninin secimi icin: cekin kodu ve kasada artik kullanilamiyorsa nedeni ('iptal' | 'suresi_doldu')
function cekDurumu(cekId) {
  const cek = cekId && db.prepare('SELECT * FROM hediye_cekleri WHERE id = ?').get(cekId);
  if (!cek) return null;
  const neden = cek.durum !== 'aktif' ? 'iptal' : cek.son_kullanma && cek.son_kullanma < yerelGun() ? 'suresi_doldu' : null;
  return { kod: cek.kod, neden, son_kullanma: cek.son_kullanma };
}

// Satis kaydi icinde cagrilir (islem acik): bakiyeyi dusurur, hareket yazar. Yarisa karsi kosullu guncelleme.
function cekleOde(cekId, satisId, tutar) {
  const r = db.prepare('UPDATE hediye_cekleri SET bakiye = round(bakiye - ?, 2) WHERE id = ? AND bakiye >= ? AND durum = ?').run(tutar, cekId, tutar - 0.0001, 'aktif');
  if (!r.changes) throw Object.assign(new Error('Hediye çekinin bakiyesi yetersiz'), { status: 409 });
  db.prepare('INSERT INTO hediye_ceki_hareketleri (cek_id, satis_id, tutar, aciklama) VALUES (?, ?, ?, ?)').run(cekId, satisId, -tutar, `Satış #${satisId}`);
}

// Bu iadenin cekle odenen payi (onceki iadelerle birlikte kurus kaymadan)
function iadePayi(satis, iadeToplam) {
  if (!satis.hediye_ceki_id || !(satis.hediye_ceki_tutari > 0) || !(satis.toplam_tutar > 0)) return 0;
  const onceki = db.prepare('SELECT COALESCE(SUM(toplam_tutar), 0) AS t, COALESCE(SUM(hediye_ceki_tutari), 0) AS h FROM iadeler WHERE satis_id = ?').get(satis.id);
  const oran = satis.hediye_ceki_tutari / satis.toplam_tutar;
  const hedef = Math.min(satis.hediye_ceki_tutari, y2((onceki.t + iadeToplam) * oran));
  return Math.max(0, y2(hedef - onceki.h));
}
function hareketYaz(cekId, iadeId, satisId, tutar, aciklama) {
  db.prepare('INSERT INTO hediye_ceki_hareketleri (cek_id, satis_id, iade_id, tutar, aciklama) VALUES (?, ?, ?, ?, ?)').run(cekId, satisId, iadeId, tutar, aciklama);
}

// Iadede cek payi musteriye nasil verilecek: 'cek' ya da 'nakit'. Secim yoksa kullanilabilen ceke geri yuklenir;
// kullanilamayan cekte secim zorunludur. Donen: { yol } ya da { hata, kod }
const IADE_YOLLARI = ['cek', 'nakit'];
function iadeYolu(satis, iadeToplam, istenen) {
  if (istenen != null && !IADE_YOLLARI.includes(istenen)) return { hata: 'Hediye çeki payı hediye çeki ya da nakit olarak verilir', kod: 400 };
  if (istenen || !(iadePayi(satis, iadeToplam) > 0)) return { yol: istenen || 'cek' };
  const { neden } = cekDurumu(satis.hediye_ceki_id) || {};
  if (!neden) return { yol: 'cek' };
  return { hata: `Satışta kullanılan hediye çeki${neden === 'iptal' ? ' iptal edilmiş' : 'nin süresi dolmuş'}. Çekle ödenen payın yeni hediye çeki mi, nakit mi verileceğini iade ekranında seçin.`, kod: 409 };
}

// Iade kaydi icinde cagrilir (islem acik). Cek payi:
//  nakit: cekin defterine iki satir yazilir (+pay, -pay); bakiye artmaz, eksi satir kasadan cikan nakittir (CEK_NAKDI)
//  cek:   kullanilabilen cekin bakiyesine doner; kullanilamayan cekin yerine o tutarda yeni cek acilir (son kullanmasi yok).
//         Yeni cek satis degildir: kasaya para girmez (IADEDEN_CEK). Iptalinde para, eski cek nasil satildiysa o yolla geri verilir.
function iadePayiniVer({ satis, iadeId, tutar, yol, kullaniciId }) {
  if (!(tutar > 0)) return;
  const eski = db.prepare('SELECT * FROM hediye_cekleri WHERE id = ?').get(satis.hediye_ceki_id);
  if (yol === 'nakit') {
    hareketYaz(eski.id, iadeId, satis.id, tutar, `İade #${iadeId}`);
    hareketYaz(eski.id, iadeId, satis.id, -tutar, `İade #${iadeId} (nakit verildi)`);
  } else if (!cekDurumu(eski.id).neden) {
    db.prepare('UPDATE hediye_cekleri SET bakiye = round(bakiye + ?, 2) WHERE id = ?').run(tutar, eski.id);
    hareketYaz(eski.id, iadeId, satis.id, tutar, `İade #${iadeId}`);
  } else {
    const yeni = Number(db.prepare('INSERT INTO hediye_cekleri (sube_id, kod, tutar, bakiye, odeme_tipi, alici_adi, kullanici_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(eski.sube_id, kodUret(), tutar, tutar, eski.odeme_tipi, eski.alici_adi, kullaniciId).lastInsertRowid);
    hareketYaz(yeni, iadeId, satis.id, tutar, `İade #${iadeId} (${eski.kod} yerine)`);
  }
}

// Bir iadede cek payindan kasadan verilen nakit (SQL). i: iadeler tablosunun sorgudaki adi
const CEK_NAKDI = (i) => `(CASE WHEN ${i}.hediye_ceki_tutari > 0 THEN (SELECT COALESCE(ROUND(-SUM(h.tutar), 2), 0) FROM hediye_ceki_hareketleri h
  WHERE h.cek_id = (SELECT s.hediye_ceki_id FROM satislar s WHERE s.id = ${i}.satis_id) AND h.iade_id = ${i}.id AND h.tutar < 0) ELSE 0 END)`;
// Ayni tutar, iade basina bir satir: uzun listeye LEFT JOIN icin
const CEK_NAKIT_LISTESI = 'SELECT iade_id, ROUND(-SUM(tutar), 2) AS tutar FROM hediye_ceki_hareketleri WHERE iade_id IS NOT NULL AND tutar < 0 GROUP BY iade_id';
// Cek satilmadi, iadede verildi (SQL): ilk hareketi bir iadenindir
const IADEDEN_CEK = '((SELECT h.iade_id FROM hediye_ceki_hareketleri h WHERE h.cek_id = hediye_cekleri.id ORDER BY h.id LIMIT 1) IS NOT NULL)';
// Iadenin cek payi nasil verildi: kasadan verilen nakit ve acildiysa yeni cek
function iadeSonucu(iadeId) {
  return {
    hediye_ceki_nakit: db.prepare(`SELECT ${CEK_NAKDI('i')} AS t FROM iadeler i WHERE i.id = ?`).get(iadeId).t,
    yeni_cek: db.prepare(`SELECT * FROM hediye_cekleri WHERE id IN (SELECT cek_id FROM hediye_ceki_hareketleri WHERE iade_id = ?) AND ${IADEDEN_CEK}`).get(iadeId) || null
  };
}

// Gun bazinda kasa etkisi: { [gun]: { satis_nakit, satis_kart, iptal_nakit, iptal_kart } } (cek satisi ve iptali)
function cekSatislariGunluk(subeId, gunSql, bas, bit) {
  const sonuc = {};
  const ekle = (g, alan, t) => {
    sonuc[g] ||= { satis_nakit: 0, satis_kart: 0, iptal_nakit: 0, iptal_kart: 0 };
    sonuc[g][alan] = y2(sonuc[g][alan] + t);
  };
  for (const r of db.prepare(`SELECT ${gunSql('olusturma')} AS g, odeme_tipi, SUM(tutar) AS t FROM hediye_cekleri WHERE NOT ${IADEDEN_CEK} AND sube_id = ? AND olusturma BETWEEN date(?, '-2 days') AND date(?, '+3 days') AND ${gunSql('olusturma')} BETWEEN ? AND ? GROUP BY g, odeme_tipi`).all(subeId, bas, bit, bas, bit))
    ekle(r.g, r.odeme_tipi === 'nakit' ? 'satis_nakit' : 'satis_kart', r.t);
  // Iptal: kullanilmamis cek iade edildi, para musteriye geri verildi
  for (const r of db.prepare(`SELECT ${gunSql('iptal_tarihi')} AS g, odeme_tipi, SUM(tutar) AS t FROM hediye_cekleri WHERE sube_id = ? AND durum = 'iptal' AND iptal_tarihi IS NOT NULL AND ${gunSql('iptal_tarihi')} BETWEEN ? AND ? GROUP BY g, odeme_tipi`).all(subeId, bas, bit))
    ekle(r.g, r.odeme_tipi === 'nakit' ? 'iptal_nakit' : 'iptal_kart', r.t);
  return sonuc;
}

module.exports = { kodUret, kodDuzelt, kullanilabilirCek, cekDurumu, cekleOde, iadePayi, iadeYolu, iadePayiniVer, iadeSonucu, CEK_NAKDI, CEK_NAKIT_LISTESI, IADEDEN_CEK, cekSatislariGunluk };
