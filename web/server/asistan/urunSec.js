// Cümledeki ürünü kataloğa göre bulur. Yazma ve okuma cümleleri aynı seçimi kullanır; emin olunmayan seçim kesinmiş gibi dönmez.
const { db } = require('../db');
const { urunAra, ekliBicimler } = require('./aracKaydi');
const { duz, kesmesiz } = require('./dil');

const kelimeler = (s) => duz(kesmesiz(s)).match(/[a-z\d]+/g) ?? [];
// Ayrı yazılmış ekler ("parol 500 ün", "vitamin c nin") ürün adı değildir.
const AYRI_EK = /(?<=\S )(?:n?[iu]n|y?[iu]|n[iu]|y?[ae]|n[ae]|[dt][ae]n?)(?= |$)/g;
// Başka işlerin sözleri bir ürün adının başına benzese de ("bana" ~ "Banat") ürün sayılmaz.
const URUN_DEGIL = /^(?:fiyat|stok|stog|kac|kritik|liste|satis|satil|sattik|goster|bugun|bana|gecen|kadar|raf|miad|miat|var|yok|kasa|fatura|gider|gorev|siparis|borc|hangi|neler|nerede|para|lira|yuzde|yap|olsun|degis|zam|indir|artir|ekle|icin|urun|ilac|nakit|kart|musteri|toplam|hepsi|butun|zaman|ile|ama|sonra|once|hafta|gun|dun|yarin|peki|olan|daha|adet|tane|kutu)/;

const adiGecen = (satirlar, soz) => satirlar.filter((r) => {
  const ad = duz(`${r.ad} ${r.barkod ?? ''}`);
  return soz.split(' ').some((k) => k.length >= 3 && (ad.includes(k) || ekliBicimler(k).some((b) => b.length >= 3 && ad.split(' ').some((x) => x.startsWith(b)))));
});

// Yazılan her kelimeyi ürün adlarıyla eşler. kalan: hiçbir adayda geçmeyen sözler; karisik: sözler ayrı ürünleri gösteriyor.
function kelimeyleBul(user, soz) {
  const hepsi = db.prepare('SELECT id, ad FROM ilaclar').all().map((r) => ({ ...r, k: kelimeler(r.ad) }));
  const sozler = soz.split(' ').filter(Boolean);
  const kalan = [];
  let aday = null;
  let karisik = false;
  const kisa = [];
  for (const k of sozler) {
    if (k.length < 3 || /^\d/.test(k)) { kisa.push(k); continue; }
    const bicimler = ekliBicimler(k).filter((b) => b.length >= 3);
    const uyan = URUN_DEGIL.test(k) ? [] : hepsi.filter((r) => r.k.some((x) => (k.length === 3 ? x === k : bicimler.some((b) => x.startsWith(b)))));
    if (!uyan.length) { kalan.push(k); continue; }
    const ortak = aday ? aday.filter((r) => uyan.includes(r)) : uyan;
    if (!ortak.length) karisik = true;
    aday = ortak.length ? ortak : [...aday, ...uyan];
  }
  // Sayı ve tek harf tek başına ürün göstermez; bulunan adayları ayırır ("parol 500", "vitamin c").
  for (const k of kisa) {
    const uyan = karisik ? [] : (aday ?? []).filter((r) => r.k.some((x) => x === k || (/^\d+$/.test(k) && new RegExp(`^${k}[a-z]`).test(x))));
    if (uyan.length) aday = uyan;
    else kalan.push(k);
  }
  const satirlar = (aday ?? []).slice(0, 5).flatMap((a) => urunAra(user, a.ad).filter((r) => r.id === a.id));
  return { satirlar, kalan, karisik };
}

// Tek başına yazılan sayı adın tamamlanmış bir sayısı olmalı: "parol 5" Parol 500 demek değildir. Barkod uzunluğundaki sayılar ayrıdır.
const sayisiUyan = (r, soz) => soz.split(' ').every((k) => !/^\d{1,7}$/.test(k) || kelimeler(r.ad).some((x) => x === k || new RegExp(`^${k}[a-z]`).test(x)));

// Dönüş: { satirlar, kalan, karisik }. yakin: yalnız benziyor; sorulmadan kullanılmaz.
function urunSec(user, ham) {
  const soz = ham.replace(AYRI_EK, '').replace(/\s+/g, ' ').trim();
  const bos = { satirlar: [], kalan: [], karisik: false };
  if (soz.length < 2) return bos;
  const dogrudan = urunAra(user, soz);
  const adli = adiGecen(dogrudan.filter((r) => !r.yakin), soz).filter((r) => sayisiUyan(r, soz));
  if (adli.length) {
    const tam = adli.filter((r) => duz(r.ad) === soz);
    return { ...bos, satirlar: tam.length === 1 ? tam : adli };
  }
  const kelimeli = kelimeyleBul(user, soz);
  if (kelimeli.satirlar.length) return kelimeli;
  // Etken maddeden, kategoriden ya da benzer yazımdan gelen sonuç kesin değildir.
  return { ...bos, satirlar: dogrudan.map((r) => ({ ...r, yakin: true })) };
}

// Ürün adı yazılmamış cümle için en son konuşulan ürün. Birden çok ürün uyarsa hepsi döner.
function sonUrun(user, onceki) {
  for (const eski of onceki) {
    const soz = kelimeler(eski).filter((k) => k.length < 4 || !URUN_DEGIL.test(k)).join(' ').replace(AYRI_EK, '');
    const { satirlar } = kelimeyleBul(user, soz);
    if (satirlar.length) return satirlar;
  }
  return [];
}

module.exports = { urunSec, sonUrun, kelimeler };
