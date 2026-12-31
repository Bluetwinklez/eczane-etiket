// Asistan izinlerindeki bölümler. Her aracın bölümü adının ilk parçasından bulunur; okuma ve yazma ayrı kapatılır.
// Rol ve ekran sınırı aracın kendi rollerindedir: buradaki ayar yetkiyi yalnız daraltır, genişletmez.
const MODULLER = [
  ['urun', 'Ürün kartı ve fiyat'],
  ['stok', 'Stok, parti ve miat'],
  ['satis', 'Satış, iade ve kampanya'],
  ['kasa', 'Kasa'],
  ['fatura', 'Fatura ve mal kabul'],
  ['tedarikci', 'Tedarikçi'],
  ['odeme', 'Ödeme, çek ve banka'],
  ['siparis', 'Sipariş ve transfer'],
  ['sayim', 'Sayım ve kalite'],
  ['rapor', 'Raporlar'],
  ['gider', 'Giderler'],
  ['gorev', 'Görev, not ve vardiya'],
  ['musteri', 'Müşteri ve veresiye'],
  ['ayar', 'İşletme bilgileri'],
];
const ON_EKLER = { iade: 'satis', iptal: 'satis', kampanya: 'satis', alacak: 'satis', finans: 'fatura', malkabul: 'fatura', cek: 'odeme', banka: 'odeme',
  transfer: 'siparis', depoiade: 'siparis', kalite: 'sayim', etiket: 'stok', not: 'gorev', vardiya: 'gorev', nobet: 'gorev',
  veresiye: 'musteri', istek: 'musteri', hatirlatma: 'musteri' };
const ADLAR = new Set(MODULLER.map(([ad]) => ad));

function modulu(aracAdi) {
  const on = aracAdi.split('.')[0];
  const ad = ON_EKLER[on] ?? on;
  return ADLAR.has(ad) ? ad : null;
}

const MODUL_IZINLERI = MODULLER.flatMap(([ad]) => [`${ad}.okuma`, `${ad}.yazma`]);


// Bir araç kendi bölümünden başka bölümlerin verisini de gösteriyorsa onların okuması da açık olmalıdır.
const EK_OKUMA = {
  'stok.fiyat': ['urun'], 'stok.fiyat-degisen': ['urun'], 'stok.deger': ['urun'], 'stok.yeterlik': ['satis'],
  'rapor.kar': ['satis', 'gider'], 'rapor.muhasebe': ['satis', 'gider', 'fatura'], 'rapor.saat': ['satis'], 'rapor.urun-kar': ['satis'], 'rapor.personel': ['satis'],
  'rapor.urun-tipi': ['satis'], 'rapor.abc': ['satis'], 'rapor.hedef-durumu': ['satis'], 'rapor.zam': ['urun'],
  'alacak.toplam': ['musteri'], 'finans.tedarikciler': ['tedarikci'], 'finans.fazla-stok': ['stok'], 'finans.fiyat-gecmisi': ['urun'], 'finans.muhasebe': ['rapor'],
  'depoiade.adaylar': ['stok'], 'kalite.imha': ['stok'], 'odeme.ekle': ['tedarikci', 'fatura'], 'malkabul.ekle': ['stok'],
};
// Yalnız yeni kayıt ekleyen işlemlerin kartında eski kayıt yoktur; ötekilerin kartı şimdiki değeri gösterir ve okuma izni ister.
const YALNIZ_EKLER = new Set(['gorev.ekle', 'not.ekle', 'gider.ekle']);

function bolumAcikMi(kapali, ad) {
  return !kapali?.includes('okuma') && !kapali?.includes(`${ad}.okuma`);
}
function okumalariAcikMi(arac, kapali) {
  if (arac.tur === 'gezinme') return true;
  const gerekli = [...(arac.tur === 'yazma' && !YALNIZ_EKLER.has(arac.ad) ? [modulu(arac.ad)] : []), ...(EK_OKUMA[arac.ad] ?? [])].filter(Boolean);
  return gerekli.every((ad) => bolumAcikMi(kapali, ad));
}

// Aracın sonucunda kalan öteki bölüm alanları. Anahtar: kapalı bölüm; değer: silinecek alan ya da sütun başlıkları.
const URUN_ALANLARI = { urun: ['satis_fiyati', 'raf_konumu', 'barkod'] };
const GIZLENEN = {
  'stok.kritik': URUN_ALANLARI, 'stok.miad': URUN_ALANLARI, 'stok.en-acil': URUN_ALANLARI, 'stok.ara': URUN_ALANLARI, 'stok.urun': URUN_ALANLARI, 'stok.skt': URUN_ALANLARI,
  'satis.ozet': { rapor: ['tahmini_kar', 'maliyeti_eksik'] }, 'satis.toplam': { rapor: ['tahmini_kar', 'maliyeti_eksik'] },
  'stok.miat-gecmis': { urun: ['Alış değeri'] }, 'stok.hareketsiz': { urun: ['Bağlı sermaye'], satis: ['Son satış'] }, 'stok.analiz': { urun: ['Risk değeri', 'Satmayan değeri'] },
  'urun.muadil': { stok: ['Stok'] }, 'siparis.oneri': { stok: ['Stok'] }, 'istek.liste': { stok: ['Stok'] },
};
function gizle(sonuc, silinecek) {
  if (Array.isArray(sonuc)) return sonuc.map((s) => gizle(s, silinecek));
  if (!sonuc || typeof sonuc !== 'object') return sonuc;
  if (Array.isArray(sonuc.basliklar)) {
    const kalan = sonuc.basliklar.map((b, i) => (silinecek.has(b) ? -1 : i)).filter((i) => i >= 0);
    return { ...sonuc, ozet: sonuc.ozet.filter((o) => !silinecek.has(o.ad)), basliklar: kalan.map((i) => sonuc.basliklar[i]),
      kisiSutunlari: sonuc.kisiSutunlari.filter(([i]) => kalan.includes(i)).map(([i, b]) => [kalan.indexOf(i), b]), satirlar: sonuc.satirlar.map((s) => kalan.map((i) => s[i])) };
  }
  return Object.fromEntries(Object.entries(sonuc).filter(([alan]) => !silinecek.has(alan)));
}
function kapaliBolumuGizle(ad, sonuc, kapali) {
  if (ad === 'satis.odeme' && !bolumAcikMi(kapali, 'musteri') && sonuc?.satirlar) return { ...sonuc, satirlar: sonuc.satirlar.filter((s) => s.odeme !== 'veresiye'), pos: null };
  if (ad === 'finans.ozet' && !bolumAcikMi(kapali, 'odeme')) return { ...sonuc, ozet: sonuc.ozet.filter((o) => o.etiket !== 'Ödeme'), notlar: sonuc.notlar.filter((n) => !/ödeme|ödendi/iu.test(n)) };
  const silinecek = new Set(Object.entries(GIZLENEN[ad] ?? {}).flatMap(([bolum, alanlar]) => (bolumAcikMi(kapali, bolum) ? [] : alanlar)));
  return silinecek.size ? gizle(sonuc, silinecek) : sonuc;
}

module.exports = { MODULLER, MODUL_IZINLERI, modulu, bolumAcikMi, okumalariAcikMi, kapaliBolumuGizle };
