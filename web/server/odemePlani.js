// Veresiye odeme plani (taksitlendirme) hesaplari
const { db } = require('./db');
const { gecerliTahsilat } = require('./cari');
const { yerelGun, gecerliGun } = require('./zaman');

const y2 = (n) => Math.round(n * 100) / 100;

// Ay ekler; ayin gunu hedef ayda yoksa ayin son gunune iner (31 Ocak + 1 ay = 28/29 Subat)
function ayEkle(gun, ay) {
  const [y, m, d] = gun.split('-').map(Number);
  const hedef = new Date(Date.UTC(y, m - 1 + ay, 1));
  const sonGun = new Date(Date.UTC(hedef.getUTCFullYear(), hedef.getUTCMonth() + 1, 0)).getUTCDate();
  hedef.setUTCDate(Math.min(d, sonGun));
  return hedef.toISOString().slice(0, 10);
}

// Toplami esit taksitlere boler; kurus farki son taksite eklenir
function taksitleriBol(toplam, sayi, ilkVade) {
  const kurus = Math.round(toplam * 100);
  const taban = Math.floor(kurus / sayi);
  const liste = [];
  for (let i = 0; i < sayi; i++) {
    const t = i === sayi - 1 ? kurus - taban * (sayi - 1) : taban;
    liste.push({ sira: i + 1, vade: ayEkle(ilkVade, i), tutar: t / 100 });
  }
  return liste;
}

// Plandan sonra yapılan ve planın borcunu azaltan hareketler:
// - Geri alınmamış tahsilat. Plan yapılırken hesapta geçerli olan çek sonradan karşılıksız çıkıp yeniden portföye alınırsa
//   yeni satırı ödeme sayılmaz, yalnız eski durumu geri getirir; plan yapılırken karşılıksız olan çek ise borcu gerçekten azaltır.
// - İade ve satış iptali, satışın borcu plandan önce yazılmışsa. Sonraki satışın iadesi yalnız kendi borcunu kapatır.
function planHareketleri(plan) {
  return db
    .prepare(
      `SELECT c.id, c.tutar, c.tarih FROM cari_hareketler c
       WHERE c.musteri_id = ?1 AND c.id > ?2 AND (
         (${gecerliTahsilat('c')} AND NOT EXISTS (SELECT 1 FROM cari_hareketler e
           WHERE e.cek_senet_id = c.cek_senet_id AND e.musteri_id = c.musteri_id AND e.tip = 'tahsilat' AND e.id <= ?2
             AND NOT EXISTS (SELECT 1 FROM cari_hareketler t WHERE t.ters_hareket_id = e.id AND t.id <= ?2)))
         OR (c.tip = 'iade' AND NOT EXISTS (SELECT 1 FROM cari_hareketler s
           WHERE s.musteri_id = c.musteri_id AND s.satis_id = c.satis_id AND s.tip = 'borc' AND s.id > ?2)))
       ORDER BY c.id`
    )
    .all(plan.musteri_id, plan.baslangic_hareket_id);
}

// Eskiden kartlar birleştirilirken bir müşteride aynı anda iki aktif plan kalabiliyordu. Bu kayıtlarda bir ödeme yalnız
// bir plana sayılır: önce eski plan dolar, artan yeni plana geçer. Eski plan sonradan iptal edilse de iptale kadar
// aldığı ödeme onda kalır. Tek planlı müşteride (plan, öncekinin iptalinden sonra kurulur) hiçbir şey değişmez.
function planOdenen(plan) {
  const eskiler = db
    .prepare("SELECT * FROM odeme_planlari WHERE musteri_id = ? AND id < ? AND (durum = 'aktif' OR iptal_tarihi > ?) ORDER BY id")
    .all(plan.musteri_id, plan.id, plan.olusturma);
  const ayrilan = new Map();
  const kurus = (h) => Math.round(h.tutar * 100) - (ayrilan.get(h.id) || 0);
  for (const eski of eskiler) {
    let bos = Math.round(eski.toplam * 100);
    for (const h of planHareketleri(eski)) {
      if (eski.durum !== 'aktif' && h.tarih > eski.iptal_tarihi) continue;
      const pay = Math.min(bos, kurus(h));
      ayrilan.set(h.id, (ayrilan.get(h.id) || 0) + pay);
      bos -= pay;
    }
  }
  return planHareketleri(plan).reduce((t, h) => t + kurus(h), 0) / 100;
}

// Planin taksitlerine odenen tutari en eskiden dagitir ve ozet cikarir
function planDurumu(plan, bugun = yerelGun()) {
  const taksitler = db.prepare('SELECT sira, vade, tutar FROM odeme_plani_taksitleri WHERE plan_id = ? ORDER BY sira').all(plan.id);
  const odenen = Math.min(planOdenen(plan), plan.toplam);
  let kalanOdeme = odenen;
  let gecikenTutar = 0;
  let gecikenSayi = 0;
  let sonraki = null;
  const detay = taksitler.map((t) => {
    const odenenBu = y2(Math.min(t.tutar, kalanOdeme));
    kalanOdeme = y2(kalanOdeme - odenenBu);
    const kalan = y2(t.tutar - odenenBu);
    let durum = 'bekliyor';
    if (kalan <= 0.001) durum = 'odendi';
    else if (t.vade < bugun) {
      durum = 'gecikti';
      gecikenTutar += kalan;
      gecikenSayi += 1;
    } else if (odenenBu > 0) durum = 'kismi';
    if (kalan > 0.001 && !sonraki) sonraki = { sira: t.sira, vade: t.vade, kalan };
    return { ...t, odenen: odenenBu, kalan, durum };
  });
  const kalan = y2(plan.toplam - odenen);
  return {
    ...plan,
    odenen: y2(odenen),
    kalan,
    tamamlandi: kalan <= 0.001,
    geciken_tutar: y2(gecikenTutar),
    geciken_taksit: gecikenSayi,
    sonraki_taksit: sonraki,
    taksitler: detay
  };
}

// Müşterinin gösterilecek planları (durumlarıyla): bitmemiş bütün planlar; hepsi bittiyse yalnız sonuncusu
function musteriPlanlari(musteriId) {
  const aktifler = db.prepare("SELECT * FROM odeme_planlari WHERE musteri_id = ? AND durum = 'aktif' ORDER BY id").all(musteriId).map((p) => planDurumu(p));
  const acik = aktifler.filter((p) => !p.tamamlandi);
  return acik.length ? acik : aktifler.slice(-1);
}

const planlariKapat = (musteriId) =>
  db.prepare("UPDATE odeme_planlari SET durum = 'iptal', iptal_tarihi = datetime('now') WHERE musteri_id = ? AND durum = 'aktif'").run(musteriId);

// Kart birleştirmede hareketler tek kartta toplanır; öbür kartın eski ödemesi plana sayılmasın diye plan kalan tutarıyla
// sürer: ödenmiş taksitler çıkar, bundan sonraki hareketler sayılır. onceki: planın birleştirmeden önceki durumu.
function birlesenPlaniKoru(onceki) {
  const plan = db.prepare('SELECT * FROM odeme_planlari WHERE id = ?').get(onceki.id);
  if (Math.abs(planDurumu(plan).odenen - onceki.odenen) < 0.001) return;
  const sonHareket = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM cari_hareketler WHERE musteri_id = ?').get(plan.musteri_id).id;
  const not = onceki.odenen > 0 ? `Kart birleştirilirken ödenmiş ${onceki.odenen.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL plandan düşüldü.` : null;
  db.prepare('UPDATE odeme_planlari SET toplam = ?, baslangic_hareket_id = ?, notlar = ? WHERE id = ?')
    .run(onceki.kalan, sonHareket, [plan.notlar, not].filter(Boolean).join(' ') || null, plan.id);
  for (const t of onceki.taksitler) {
    if (t.durum === 'odendi') db.prepare('DELETE FROM odeme_plani_taksitleri WHERE plan_id = ? AND sira = ?').run(plan.id, t.sira);
    else if (t.odenen > 0) db.prepare('UPDATE odeme_plani_taksitleri SET tutar = ? WHERE plan_id = ? AND sira = ?').run(t.kalan, plan.id, t.sira);
  }
}

// Aktif ve henuz bitmemis planlar
function acikPlanlar() {
  const planlar = db
    .prepare(
      `SELECT p.*, m.ad_soyad, m.telefon FROM odeme_planlari p
       JOIN musteriler m ON m.id = p.musteri_id
       WHERE p.durum = 'aktif' ORDER BY p.id`
    )
    .all();
  return planlar.map((p) => planDurumu(p)).filter((p) => !p.tamamlandi);
}

function planGovdesiDenetle(b, bakiye) {
  const sayi = Number(b.taksit_sayisi);
  if (!Number.isInteger(sayi) || sayi < 2 || sayi > 24) return { hata: 'Taksit sayısı 2 ile 24 arasında olmalı' };
  const ilkVade = b.ilk_vade;
  if (!gecerliGun(ilkVade)) return { hata: 'İlk vade tarihi geçersiz' };
  if (ilkVade < yerelGun()) return { hata: 'İlk vade bugünden önce olamaz' };
  const toplam = b.toplam == null || b.toplam === '' ? y2(bakiye) : y2(Number(b.toplam));
  if (!(toplam > 0)) return { hata: 'Planlanacak tutar sıfırdan büyük olmalı' };
  if (toplam > bakiye + 0.001) return { hata: `Plan tutarı borçtan fazla olamaz (borç: ${bakiye.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL)` };
  if (toplam / sayi < 1) return { hata: 'Taksit tutarı en az 1 TL olmalı' };
  const notlar = typeof b.notlar === 'string' && b.notlar.trim() ? b.notlar.trim().slice(0, 300) : null;
  return { sayi, ilkVade, toplam, notlar };
}

module.exports = { ayEkle, taksitleriBol, planDurumu, musteriPlanlari, planlariKapat, birlesenPlaniKoru, acikPlanlar, planGovdesiDenetle };
