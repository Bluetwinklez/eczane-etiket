// Medula başlıklarında geçebilecek sözcükler. Tanınmayan bir başlık yalnız bu sözcüklerden oluştuğu ölçüde yazılır;
// listede olmayan sözcük (hasta, hekim ya da eczane adı olabilir) ekrandan çıkmaz. Aynı liste Tampermonkey betiğinde de vardır.
const SOZCUKLER = 'a ac adedi adet adi ait alan alim alinan ana ara aralik arasi avans b barkod bas basi baslangic bedel bedeli bekleyen belge beyan bilgi bilgileri bilgisi bin birim bitis borc brut bu c cari cesit cins cikis d dahil dahili degeri detay devir dis diger dogum doktor dokum donem donemi donemler donus durum durumu e eczane ek eksi emanet emekli evrak fark farki fatura faturasi fazla fis fiyat fiyati geri gelen genel gereken giden giris gonderim gore grubu grup gun gunu hak hakedis hasta hareket hekim hesap hizmet iade iadesi icra id ilac ilaci ilk imza indirim indirimi iptal islem itiraz kabul kalan kamu kan kapsam karekod kart katilim katki kayit kdv kesilen kesin kesinti kimlik kisi kod kodu kontrol kullanim kurum kutu liste listesi mahsup malzeme matrah miktar miktari muayene mustahaklik neden nedeni net no not numara numarasi odeme odemesi odenecek odenen odenmesi odenmis onceki oran orani pay payi prim protokol r rapor recete receteleri ref referans ret sayi sayisi sebep sebebi seri sgk sicil sigortali sira son sonuc soyad soyadi sozlesme sube suresi sut t takip taksit tarih tarihi tc teblig teshis tescil teslim tesis tibbi tip tipi tl toplam toplami tur turu tutar tutari ucret ucreti urun ust vade vergi versiyon yatan yatirilan yatirilmasi yeni yil yili yurt yurtdisi zaman aciklama aciklamasi gerekce gerekcesi unvan'.split(' ');
const KUME = new Set(SOZCUKLER);
const kucult = (s) => String(s ?? '').toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/[âàá]/g, 'a').replace(/î/g, 'i').normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();

// "Fatura Bedeli" olduğu gibi kalır; "AYŞE Tutarı" → "[?] tutari". Hiç bilinen sözcük yoksa null.
function guvenliBaslik(baslik) {
  const s = kucult(baslik).split(' ').filter(Boolean).slice(0, 12);
  if (!s.some((x) => KUME.has(x))) return null;
  return s.map((x) => (KUME.has(x) ? x : '[?]')).join(' ').replace(/\[\?\](?: \[\?\])+/g, '[?]');
}

module.exports = { SOZCUKLER, KUME, guvenliBaslik, kucult };
