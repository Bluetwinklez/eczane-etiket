// Hediye ceki: satilan cek musteriden onceden alinan paradir (ciro degil). Kasada odeme olarak kullanilir:
// satisin tutari ve cirosu degismez, yalnizca kasaya giren nakit/kart cekle odenen kadar az beklenir.
// Iadede cekle odenen pay cekin bakiyesine geri yuklenir.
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

// Satis kaydi icinde cagrilir (islem acik): bakiyeyi dusurur, hareket yazar. Yarisa karsi kosullu guncelleme.
function cekleOde(cekId, satisId, tutar) {
  const r = db.prepare('UPDATE hediye_cekleri SET bakiye = round(bakiye - ?, 2) WHERE id = ? AND bakiye >= ? AND durum = ?').run(tutar, cekId, tutar - 0.0001, 'aktif');
  if (!r.changes) throw Object.assign(new Error('Hediye çekinin bakiyesi yetersiz'), { status: 409 });
  db.prepare('INSERT INTO hediye_ceki_hareketleri (cek_id, satis_id, tutar, aciklama) VALUES (?, ?, ?, ?)').run(cekId, satisId, -tutar, `Satış #${satisId}`);
}

// Iade icinde cagrilir: bu iadenin cekle odenen payi (onceki iadelerle birlikte kurus kaymadan) ceke geri yuklenir
function iadePayi(satis, iadeToplam) {
  if (!satis.hediye_ceki_id || !(satis.hediye_ceki_tutari > 0) || !(satis.toplam_tutar > 0)) return 0;
  const onceki = db.prepare('SELECT COALESCE(SUM(toplam_tutar), 0) AS t, COALESCE(SUM(hediye_ceki_tutari), 0) AS h FROM iadeler WHERE satis_id = ?').get(satis.id);
  const oran = satis.hediye_ceki_tutari / satis.toplam_tutar;
  const hedef = Math.min(satis.hediye_ceki_tutari, y2((onceki.t + iadeToplam) * oran));
  return Math.max(0, y2(hedef - onceki.h));
}
function ceketGeriYukle(cekId, iadeId, satisId, tutar) {
  if (!(tutar > 0)) return;
  db.prepare('UPDATE hediye_cekleri SET bakiye = round(bakiye + ?, 2) WHERE id = ?').run(tutar, cekId);
  db.prepare('INSERT INTO hediye_ceki_hareketleri (cek_id, satis_id, iade_id, tutar, aciklama) VALUES (?, ?, ?, ?, ?)').run(cekId, satisId, iadeId, tutar, `İade #${iadeId}`);
}

// Gun bazinda kasa etkisi: { [gun]: { satis_nakit, satis_kart, iptal_nakit, iptal_kart } } (cek satisi ve iptali)
function cekSatislariGunluk(subeId, gunSql, bas, bit) {
  const sonuc = {};
  const ekle = (g, alan, t) => {
    sonuc[g] ||= { satis_nakit: 0, satis_kart: 0, iptal_nakit: 0, iptal_kart: 0 };
    sonuc[g][alan] = y2(sonuc[g][alan] + t);
  };
  for (const r of db.prepare(`SELECT ${gunSql('olusturma')} AS g, odeme_tipi, SUM(tutar) AS t FROM hediye_cekleri WHERE sube_id = ? AND olusturma BETWEEN date(?, '-2 days') AND date(?, '+3 days') AND ${gunSql('olusturma')} BETWEEN ? AND ? GROUP BY g, odeme_tipi`).all(subeId, bas, bit, bas, bit))
    ekle(r.g, r.odeme_tipi === 'nakit' ? 'satis_nakit' : 'satis_kart', r.t);
  // Iptal: kullanilmamis cek iade edildi, para musteriye geri verildi
  for (const r of db.prepare(`SELECT ${gunSql('iptal_tarihi')} AS g, odeme_tipi, SUM(tutar) AS t FROM hediye_cekleri WHERE sube_id = ? AND durum = 'iptal' AND iptal_tarihi IS NOT NULL AND ${gunSql('iptal_tarihi')} BETWEEN ? AND ? GROUP BY g, odeme_tipi`).all(subeId, bas, bit))
    ekle(r.g, r.odeme_tipi === 'nakit' ? 'iptal_nakit' : 'iptal_kart', r.t);
  return sonuc;
}

module.exports = { kodUret, kodDuzelt, kullanilabilirCek, cekleOde, iadePayi, ceketGeriYukle, cekSatislariGunluk };
