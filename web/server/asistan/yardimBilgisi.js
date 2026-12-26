// "Nasıl yapılır", "nerede" sorularının yanıtları. Düğme ve ekran adları programdaki yazılardır; burada olmayan adım uydurulmaz.
// [başlık, düz (Türkçe harfsiz) eşleşme, yanıt, ekran]
const KONULAR = [
  ['Telefonu bağlama', /telefon\w* .*(?:bagla|esle|kur)|(?:bagla|esle)\w* .*telefon|\bqr\b|telefondan .*(?:gir|kullan)/, 'Bilgisayarda program açık, telefon da aynı personel Wi-Fi ağında olsun. Yönetici “Telefonu Bağla” ekranını açar; telefonda “Bağlantı QR kodunu okut” ile kod okutulur. İki ekrandaki kod aynıysa “İzin ver”e basın. QR okunmazsa telefonda “Sunucu seç” bölümüne sunucu adresini yazıp “Bağlan”a basın. iPhone’da Ayarlar → Gizlilik ve Güvenlik → Yerel Ağ izni açık olmalı.', 'telefon-bagla'],
  ['Raf sayımı', /\bsayim\w*/, 'Eczacı ya da yönetici Stok Sayımı ekranında “Yeni sayım başlat”a basar. Çalışanlar telefonda Karekod sekmesinden aynı sayıma katılır. Bütün raflar kapanmadan sayım tamamlanamaz; fark çıkan ürünler ikinci kez sayılır. Sayılmayan ürünün stoğu sıfırlanmaz.', 'sayim'],
  ['Fatura ekleme', /fatura\w* .*(?:ekle|yukle|gir|tara|oku|kaydet|onayla|isle)/, 'Faturalar ekranında “Fotoğraf / PDF yükle”, “Kamerayla tara” ya da “Elle gir” ile başlayın. Okunan alanları kontrol edip “Kaydet ve onayla”ya basın (Ctrl+Enter). Ürünleri stoğa almak için ardından Mal Kabul ekranını kullanın.', 'faturalar'],
  ['Mal kabul', /mal kabul|stoga (?:al|ekle|gir|isle)|gelen mal/, 'Mal Kabul ekranında ürünleri “+ Ekle” ile ya da onaylı faturadan getirin; parti ve SKT alanlarını doldurup “Mal Kabulü Kaydet”e basın.', 'mal-kabul'],
  ['Yeni ürün ve fiyat', /(?:yeni )?(?:urun|ilac)\w* .*(?:ekle|ac|tanimla|kaydet)|fiyat\w* .*(?:degis|guncelle)|toplu fiyat/, 'Stok ve Miat ekranında “+ Yeni Ürün” ile ürün açılır, “Düzenle” ile fiyat, raf ve kritik stok değişir. Bütün fiyatları yüzdeyle değiştirmek için “Toplu Fiyat” kullanılır. Bana “parolün fiyatını 45 yap” diye de yazabilirsiniz; önce eski ve yeni değeri gösteririm.', 'ilaclar'],
  ['Stok çıkışı ve imha', /imha|stok\w* .*(?:cikis|dus|duzelt|eksilt)|miad\w* .*(?:ne yap|cikar)/, 'Stok ve Miat ekranında ürünün “Çıkış/İmha” düğmesini kullanın ve nedenini yazın. Adet düzeltmesini bana da yazabilirsiniz: “parolden 5 tane düş kırıldı”.', 'ilaclar'],
  ['Satış iptali ve iade', /iade|satis\w* .*(?:iptal|geri)/, 'Bugünkü satış iptal edilebilir; daha eski satış için iade alınır. İadeler ekranında satışı bulup “İade Başlat”, ardından “İadeyi Onayla”ya basın. Depoya iade ayrı bir ekrandadır: Depoya İade.', 'iadeler'],
  ['Satış yapma', /\bsatis\w* .*(?:yap|gir|tamamla)|nasil sat/, 'Satış ekranında ürünü okutun ya da adıyla arayın, adedi kontrol edin ve ödeme yolunu seçip satışı tamamlayın.', 'satis'],
  ['Sipariş', /\bsiparis\w*/, 'Siparişler ekranında “Yeni sipariş” ile elle, “Otomatik sipariş listesi” ile kritik stoktan hazırlanır; “Seçilenleri taslak sipariş yap” ile kaydedilir. Depoya verdikten sonra “Gönderildi Olarak İşaretle”, mal gelince “Teslim Alındı (Stoğa Ekle)” düğmesi kullanılır.', 'siparisler'],
  ['Şube transferi', /transfer/, 'Transferler ekranında “Taslak oluştur” ile ürünleri seçin, “Transferi Gönder” ile çıkışı yapın. Karşı şube “Teslim Al” deyince stoğa girer.', 'transferler'],
  ['Veresiye tahsilatı', /veresiye|tahsil|borc\w* .*(?:al|kapat|sil)/, 'Veresiye Defteri’nde müşterinin “Hesap / Tahsilat” düğmesine basın, tutarı yazıp “Tahsil Et”e basın.', 'veresiye'],
  ['Kasa kapatma', /\bkasa\w*|gun sonu|kor kapanis/, 'Kasa Kapanışı ekranında çekmecedeki nakdi sayıp yazın ve günü kapatın; program beklenen tutarla farkı gösterir. Kör kapanış açıksa kasiyer beklenen tutarı görmez.', 'kasa-kapanisi'],
  ['Kampanya', /kampanya|indirim/, 'Kampanyalar ekranında “Yeni kampanya” ile indirimi, ürün ya da kategoriyi ve tarihlerini yazın. Reçeteli ilaca kampanya uygulanmaz.', 'kampanyalar'],
  ['Hediye çeki', /hediye cek/, 'Hediye Çekleri ekranında tutarı yazıp “Çeki oluştur”a basın. Çek satışı ciroya sayılmaz; çek kullanıldığında satış ciroya girer.', 'hediye-cekleri'],
  ['Gider ekleme', /gider|masraf/, 'Giderler ekranında “Yeni gider” ile tutar, kategori ve tarih yazılır. Bana “200 lira kargo gideri ekle” diye de yazabilirsiniz.', 'giderler'],
  ['Raf etiketi', /etiket/, 'Etiketler ekranında ürünleri seçip “Yazdır”a basın. Zam sonrası için Zam Günü ekranında “Raf etiketlerini bas” düğmesi var.', 'etiketler'],
  ['Zam günü', /\bzam\b/, 'Zam Günü ekranında “Listele” ile ürünleri getirin, “Hesapla” ile yeni fiyatları görün, sonra raf etiketlerini basın.', 'zam-gunu'],
  ['Yedek alma', /yedek/, 'Yedekleme ekranı yöneticiye açıktır: “Şimdi Yedek Al” ile yedek alınır, “Yedeği İndir” ile dosyası indirilir. Yedek işlemlerini ben yapamam.', 'yedekleme'],
  ['Müşteri kartı', /musteri/, 'Müşteriler ekranında “Yeni müşteri” ile kart açılır. Aynı kişi iki kez kayıtlıysa “Çift kayıtları birleştir” kullanılır.', 'musteriler'],
  ['Tedarikçi', /tedarikci|depo ekle|firma ekle/, 'Tedarikçiler ekranında “Yeni tedarikçi” ile firma açılır, “Cari Hesap” ile borç ve ödemeler görülür.', 'tedarikciler'],
  ['Banka hareketi yükleme', /banka/, 'Banka Mutabakatı ekranına bankadan indirdiğiniz CSV ya da TXT dosyasını yükleyin; dosyada Tarih ve Tutar sütunları olmalı.', 'banka-mutabakati'],
  ['e-Arşiv', /e ?-?arsiv/, 'Kasada “e-Arşiv fatura” seçilince dosya hazırlanır. e-Arşiv ekranından indirilen XML dosyasını entegratörünüze ya da GİB portalına siz yüklersiniz; program göndermez.', 'e-arsiv'],
  ['Kullanıcı ve şifre', /kullanici|personel ekle|sifre/, 'Kullanıcı açma, rol ve şifre işlemleri yöneticinin Kullanıcılar ekranındadır. Bunları ben yapamam.', 'kullanicilar'],
  ['Görev', /gorev/, 'Görevler ekranında “Yeni görev” ile eklenir. Bana “görev ekle dolabı kontrol et” diye de yazabilirsiniz.', 'gorevler'],
];
const SORU = /\bnasil\b|\bnerede\w*\b|\bnereden\b|\bne ise yar|\bne demek\b|\bnedir\b|\bogret|\banlat\b|\badim adim\b/;

function yardimBul(d) {
  // "Siparişi nerede kaldı" bir kaydı sorar, ekran tarifini değil.
  if (!SORU.test(d) || /\bner(?:e)?de kal/.test(d)) return null;
  const k = KONULAR.find(([, desen]) => desen.test(d));
  return k && { yanit: k[2], sayfa: k[3], baslik: k[0] };
}
const konuBul = (d) => KONULAR.filter(([ad, desen]) => desen.test(d) || d.includes(ad.toLocaleLowerCase('tr-TR'))).slice(0, 2).map(([ad, , yanit]) => ({ konu: ad, yanit }));

module.exports = { KONULAR, yardimBul, konuBul };
