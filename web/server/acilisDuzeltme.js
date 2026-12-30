// Veri taşımayla gelen açılış borcunu düzeltme. Taşınan satır değişmez ve silinmez; fark, fişten ya da tahsilattan ayrı
// tanınan yeni satırla yazılır (cari.js acilisDuzeltmesi). Alınmış ya da verilmiş para değildir: kasaya, tahsilat
// toplamlarına, son tahsilata ve taksitlere girmez.
const { db } = require('./db');
const { tutarOku, tlMetni, metinOku } = require('./girdi');
const { ACILIS_DUZELTME_ONEKI, acilisSatiri, tasinanAcilis, musteriBakiyesi, cariHareketEkle } = require('./cari');
const OP = require('./odemePlani');

const EN_YUKSEK = 100000000;
const kurus = (n) => Math.round(n * 100);
const hata = (status, mesaj, ek) => ({ status, govde: { error: mesaj, ...ek } });

// Bugünkü açılış borcu: taşınan satırlar ile önceki düzeltmeler, kuruş olarak. Taşınan satır yoksa null.
// Kartlar birleştirildiyse taşınan satırlar ayrı şubelerde olabilir; ilk sırada en eskisinin şubesi bulunur.
function acilisSubeleri(musteriId) {
  if (!db.prepare(`SELECT 1 FROM cari_hareketler WHERE musteri_id = ? AND ${tasinanAcilis()} LIMIT 1`).get(musteriId)) return null;
  return db.prepare(
    `SELECT sube_id, CAST(ROUND(SUM(CASE WHEN tip = 'borc' THEN tutar ELSE -tutar END) * 100) AS INTEGER) AS kurus
     FROM cari_hareketler WHERE musteri_id = ? AND ${acilisSatiri()} GROUP BY sube_id ORDER BY MIN(id)`
  ).all(musteriId);
}
const topla = (subeler) => subeler.reduce((t, s) => t + s.kurus, 0);

function acilisBorcu(musteriId) {
  const subeler = acilisSubeleri(musteriId);
  return subeler && topla(subeler) / 100;
}

// Farkı şubelere böler: azaltma önce açılış borcu olan şubelerden düşer, artırma önce açılışı eksi olanları kapatır; artan
// ilk şubeye yazılır. Tek şubede (olağan durum) tek satırdır.
function farkiBol(subeler, fark) {
  const yon = Math.sign(fark);
  let kalan = Math.abs(fark);
  const paylar = subeler.map((s) => {
    const pay = Math.min(kalan, Math.max(0, -yon * s.kurus));
    kalan -= pay;
    return { sube_id: s.sube_id, kurus: pay };
  });
  paylar[0].kurus += kalan;
  return paylar.filter((p) => p.kurus > 0);
}

// İşlem (BEGIN IMMEDIATE) içinde çağrılır; 201 dışındaki yanıtta çağıran geri alır
function duzelt(musteriId, govde, kullaniciId) {
  const dogru = tutarOku(govde.dogru_tutar);
  const gorulen = tutarOku(govde.gorulen_tutar);
  if (!(Math.abs(dogru) <= EN_YUKSEK)) return hata(400, 'Doğru açılış borcunu yazın');
  if (!Number.isFinite(gorulen)) return hata(400, 'Ekranda görünen açılış borcu gönderilmedi; sayfayı yenileyip yeniden deneyin');
  const neden = metinOku(govde.neden);
  if (!neden || neden.length < 3 || neden.length > 200) return hata(400, 'Düzeltme nedenini 3 ile 200 karakter arasında yazın');

  const musteri = db.prepare('SELECT id, anonimlestirme_tarihi FROM musteriler WHERE id = ?').get(musteriId);
  if (!musteri) return hata(404, 'Müşteri bulunamadı');
  if (musteri.anonimlestirme_tarihi) return hata(409, 'Anonimleştirilen müşterinin açılış borcu düzeltilemez');
  const subeler = acilisSubeleri(musteri.id);
  if (!subeler) return hata(409, 'Bu müşterinin eski programdan taşınan açılış borcu yok', { kod: 'acilis_yok' });
  const simdiki = topla(subeler);
  const bakiye = musteriBakiyesi(musteri.id);
  if (simdiki !== kurus(gorulen)) {
    return hata(409, `Açılış borcu bu sırada değişti, şimdi ${tlMetni(simdiki / 100)}. Yeni tutarlara bakıp yeniden kaydedin.`,
      { kod: 'acilis_degisti', acilis: simdiki / 100, bakiye });
  }
  const fark = kurus(dogru) - simdiki;
  if (!fark) return hata(400, 'Yazdığınız tutar şimdiki açılış borcuyla aynı');

  // Plan sessizce kapatılmaz ve değiştirilmez: kalan taksitler yeni borcu aşacaksa önce plan iptal edilir
  const yeniBakiye = (kurus(bakiye) + fark) / 100;
  const planKalan = OP.musteriPlanlari(musteri.id).filter((p) => !p.tamamlandi).reduce((t, p) => t + kurus(p.kalan), 0);
  if (fark < 0 && planKalan > 0 && planKalan > kurus(yeniBakiye)) {
    return hata(409, `Ödeme planında kalan ${tlMetni(planKalan / 100)}, düzeltmeden sonraki borçtan (${tlMetni(yeniBakiye)}) fazla olur. ` +
      'Önce ödeme planını iptal edin, açılış borcunu düzeltin, sonra yeni plan yapın.', { kod: 'odeme_plani' });
  }

  const hareketler = farkiBol(subeler, fark).map((p) => cariHareketEkle({
    musteri_id: musteri.id, sube_id: p.sube_id, tip: fark > 0 ? 'borc' : 'tahsilat', tutar: p.kurus / 100,
    aciklama: ACILIS_DUZELTME_ONEKI + neden, kullanici_id: kullaniciId
  }));
  return { status: 201, govde: { hareketler, eski_acilis: simdiki / 100, acilis: kurus(dogru) / 100, fark: fark / 100, bakiye: musteriBakiyesi(musteri.id) } };
}

module.exports = { acilisBorcu, duzelt };
