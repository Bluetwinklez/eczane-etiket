# Medula'yı ilk kez deneyin

Bu bağlantılar gerçek bir Medula hesabında **henüz denenmedi**. Uydurma sayfalar ve sahte bir yerel sunucuyla sınandı. Aşağıdaki sırayı izleyin; bir sayı tutmazsa kaydetmeyin.

Eczam Medula'ya sizin yerinize giriş yapmaz ve Medula ekran şifrenizi istemez.

## Başlamadan

1. Yedek alın.
2. Bilgisayarın tarih ve saatini denetleyin.
3. Medula ekranını yanınızda açık tutun.

## A. Günlük reçeteler (SGK web servisi)

Kamu bağlantıları ekranındaki Medula bölümü:

1. `.env` dosyasında web servis kullanıcı adı ve şifresi, ekranda eczane kodu dolu olsun. Eksik olan **Bağlantı durumu** kartında yazar.
2. Bağlantıyı **Canlı** yapın. Kendiliğinden alma kutusunu boş bırakın.
3. **Bağlantıyı sına** düğmesine basın. Hiçbir reçete ya da stok yazılmaz.
4. Az reçeteli, bitmiş bir gün seçip **Önizle (kaydetmez)** düğmesine basın.
5. Reçete sayısını, numaraları, adetleri ve tutarları Medula ekranıyla karşılaştırın.
6. Hepsi aynıysa o tek gün için **Reçeteleri al** düğmesine basın. Satış ve stok bu adımda değişir.
7. Birkaç gün elle alıp sorun görmezseniz kendiliğinden alma kutusunu açın.

### Sınama durursa

| Durduğu yer | Ne yapın |
|---|---|
| Ayarlar | Kartta yazan eksik bilgiyi tamamlayın. |
| İnternet | Kabloyu, modemi ve başka bir siteyi deneyin. |
| SGK sunucusuna ulaşma | Daha sonra yeniden deneyin. Medula ekranı da açılmıyorsa SGK'nın düzelmesini bekleyin. |
| Güvenli bağlantı | Tarih ve saati düzeltin. Doğruysa antivirüs ya da güvenlik duvarı araya giriyor olabilir. |
| Kullanıcı adı, şifre ve eczane yetkisi | Bilgileri düzeltin, Eczam'ı yeniden başlatıp yeniden sınayın. Hesap kilitlenmesin diye kendiliğinden deneme durur. SGK'nın kendi mesajı da gösterilir. |
| SGK yanıtının okunması | Hiçbir şey yazılmadı. **Sorun raporu** çıkarın. |

### Kendiliğinden alma nasıl davranır?

- Bağlantı hatasında bekleme her seferinde uzar: 30 dakika, 1, 2, 4, en çok 8 saat.
- Şifre ya da yetki reddedilirse durur. Ayar değişince ya da siz sınayıp başarılı olunca sürer. SGK nedeni anlaşılmayan bir ret verirse üçüncüde durur.
- Bir gün, ancak bittikten sonra ve bütün reçeteleri yazılarak alındıysa tamam sayılır.
- Son 7 günün eksiği kendiliğinden tamamlanır. Daha eskisi kartta görünür; **Eksik günleri al** ile aralık seçin (en çok 92 gün). İş durdurulabilir ve program kapanırsa kaldığı günden sürer. Alınmış reçete ikinci kez yazılmaz.
- Okunamayan reçete diğerlerini durdurmaz; **Yazılamayan reçeteler** satırında nedeniyle görünür.

## B. Fatura, kesinti ve ek fatura sayfaları (tarayıcı düğmesi)

**SGK Alacakları → Medula'dan aktar** sekmesi:

1. **Reçete Oku** ekranında bağlantı oluşturun. Tampermonkey kodunu yeniden kopyalayın (sürüm 1.2).
2. Medula'da kısa bir dönemin sayfasını açıp **Fatura/ödeme sayfasını Eczam'a gönder** düğmesine basın.
3. Liste birden çok sayfaysa hepsini açıp gönderin. Medula ekranı aralığı yazıyorsa Eczam hangisinin eksik olduğunu gösterir; **Listeyi birlikte önizle** düğmesine basın. Yazmıyorsa sayfaları işaretleyip birlikte önizleyin.
4. Sütunları, satır sayısını ve toplamı Medula ekranıyla karşılaştırın.
5. Başlıklar tanınmadıysa sayfa türünü ve sütunları örneklere bakarak seçin. Seçiminiz kaydedince hatırlanır; **Hatırlanan seçimi sıfırla** ile silinir.
6. Önce tek satır kaydedip kaydı açın. Doğruysa sayfayı yeniden gönderip kalanını kaydedin; kaydedilmiş satır çoğalmaz.

### Düğme hata verirse

| İleti | Ne yapın |
|---|---|
| Eczam'a ulaşılamadı | Eczam açık mı? İletideki adresi yeni sekmede açın. |
| Adres yanlış olabilir / Eczam bulunamadı | Bağlantıyı yeniden oluşturup kodu yeniden kopyalayın. |
| Eşleştirmenin süresi dolmuş | Bağlantı 8 saat geçerlidir. Yenisini oluşturup kodu yeniden kopyalayın. |
| Sayfanın başlıkları tanınmadı | Onaylarsanız yalnız sayı, tarih ve kodlar gider; sütunları Eczam'da seçersiniz. |
| Tablo bulunamadı | Sayfa tam açılınca yeniden deneyin ya da metni kopyalayıp yapıştırın. |
| Liste çok uzun | Dönemi daraltın. Eczam bir önizlemede en çok 500 satır (fatura reçete listesinde 5000) aktarır. |
| Betik eski | Kodu yeniden kopyalayın. |

Tutmayan toplam, eksik satır ya da iki türlü okunabilen tarih ve tutar varsa kayıt, siz onaylayana kadar kapalıdır.

## Yanlış aktarımı geri alma

- **Reçete:** Satış iadeleri ekranında o satışı iade edin; stok geri gelir. Medula'daki reçete değişmez, gerekiyorsa Medula'da ayrıca işlem yapın.
- **Fatura:** Faturayı açıp **İptal et** deyin. Bu düğme taslak ve teslim edilmiş faturada görünür; ödeme yazıldıysa önce ödemeyi geri alın.
- **Kesinti ya da ödeme:** Kaydı açıp geri alın.
- Çok sayıda kayıt yanlışsa yeni kayıt girmeden denemeden önceki yedeğe dönün.

## Sorun raporu

**Sorun raporu** düğmesi küçük bir metin gösterir. İçinde program sürümü, durulan adım, hata türü, bilinen sütun başlıkları, sütun türleri ve satır sayıları vardır. Hasta, TC, reçete no, tutar, kullanıcı adı, şifre, eczane kodu ve adres yoktur; tanınmayan sözcük `[?]` olur. Rapor hiçbir yere gönderilmez. Okuyup isterseniz siz kaydedip paylaşırsınız.

## Ne, nerede, ne kadar saklanır?

- Gönderilen fatura sayfası kişisel sütunları silinmiş hâlde, kullanıcıya ve şubeye özel olarak 8 saat veritabanında bekler. Aktarınca ya da listeden kaldırınca silinir. Program yeniden başlasa da kaybolmaz.
- Bağlantı anahtarının yalnız özeti saklanır.
- Etiket için gönderilen reçete metni hasta bilgisi taşıdığı için diske yazılmaz; bellekte bir saat durur ve yeniden başlatınca silinir.
- Bekleyen sayfalar, eşleştirme ve alınan gün kayıtları JSON yedeğine girmez, yedekten dönünce de silinir. Güncelleme öncesi alınan veritabanı kopyası o an bekleyen sayfaları içerir.
- Yedekten dönünce bağlantı durumu sıfırlanır; eksik günleri aralık seçerek alın.
