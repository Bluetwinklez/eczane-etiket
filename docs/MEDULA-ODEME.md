# SGK Alacakları: fatura, kesinti ve ödeme takibi

Rapor menüsündeki **SGK Alacakları** ekranı, SGK'ya kestiğiniz faturaları, SGK'nın yaptığı kesintileri ve bankaya gelen parayı tek yerde izler.

**Önce bunu bilin:** Bu özellik gerçek bir Medula hesabına erişmeden, uydurma örnek sayfalarla geliştirildi. Medula ekranındaki başlıklar farklıysa bazı sütunlar tanınmayabilir. İlk aktarımda aşağıdaki "İlk aktarımda kontrol edin" bölümünü ve [deneme listesini](MEDULA-DENEME.md) uygulayın. Program Medula'ya giriş yapmaz, şifrenizi istemez ve Medula'da hiçbir şeyi değiştirmez.

## 1. Bir kez yapılacak ayarlar

**Ayarlar** sekmesini yönetici doldurur:

- **Ödeme ayı ve günü:** Kendi sözleşmenize göre girin. Boş bırakırsanız program beklenen tarih göstermez.
- **Son teslim günü:** Girerseniz, bu günden sonra teslim edilen faturanın beklenen ödemesi bir ay kayar.
- **İtiraz süresi:** Gün olarak girin. Boşsa hatırlatma yapılmaz.
- **Ek fatura KDV oranları:** Başlangıçta %10 (indirim) ve %20 (hizmet bedeli) yazar. Geçerli oranları muhasebecinizle doğrulayın.
- **Fatura grupları:** Medula'da gördüğünüz gruplara göre ekleyip düzenleyebilirsiniz.

## 2. Medula düğmesini yenileyin

Fatura düğmesi, Tampermonkey kodundadır; güncel sürüm 1.2'dir. Eski kod kendiliğinden güncellenmez:

1. Eczam'da **Reçete Oku → Medula'dan gelen reçeteler** bölümünden 8 saatlik bağlantı oluşturun.
2. Masaüstü programındaki Medula ayarlarında **Tampermonkey Kodu** düğmesine basıp bağlantıyı yapıştırın.
3. Üretilen yeni kodu Tampermonkey'deki eski kodun yerine yapıştırıp kaydedin.

Web bağlantısı verilmeden üretilen kodda fatura düğmesi görünmez.

## 3. Sayfayı aktarın

1. Medula'da fatura listesi, ek fatura, kesinti, fatura reçete listesi ya da emekli katılım payı sayfasını açın.
2. **Fatura/ödeme sayfasını Eczam'a gönder** düğmesine basın.
3. Eczam'da **SGK Alacakları → Medula'dan aktar** sekmesinde **Önizle** düğmesine basın. Gönderilen sayfa 8 saat bekler; program yeniden başlasa da kaybolmaz.

Liste birden çok sayfa sürüyorsa her sayfayı açıp gönderin, sonra **Listeyi birlikte önizle** düğmesine basın. Eksik aralık ekranda yazar.

Düğme çalışmazsa sayfadaki metni kopyalayıp yapıştırabilir ya da kaydedilmiş sayfa, PDF, Excel veya CSV dosyası seçebilirsiniz. Taranmış (fotoğraf) PDF okunmaz.

Hasta adı ve kimlik numarası sütunları gönderilmez, 11 haneli sayılar gizlenir. Şifre, gizli alan ve çerezler okunmaz. Açıklama metninde serbest yazılmış bir ad her zaman tanınamayabilir; önizlemede görürseniz o satırı kaydetmeyin.

### Önizlemede ne görürsünüz?

- Her değerin altında Medula'daki hangi başlıktan okunduğu yazar.
- Tanınmayan sütunu **Sütun eşlemesi** listesinden siz seçersiniz. Aynı sayfa düzeni bir daha gelince seçiminiz hatırlanır; isterseniz sıfırlarsınız.
- Satırların toplamı sayfadaki toplamla karşılaştırılır. Tutmuyorsa kırmızı görünür ve ayrıca onay ister.
- Aynı sayfayı yeniden aktarmak kaydı çoğaltmaz. Değişen değer "eski → yeni" olarak görünür.
- Siz **Seçilen satırı kaydet** düğmesine basmadan hiçbir şey yazılmaz.
- Medula'da "ödendi" yazması ödeme kaydı açmaz. Ödeme, para bankaya gelince kaydedilir.

## 4. İlk aktarımda kontrol edin

İlk aktarımı küçük bir dönemle yapın ve Medula ekranını yanınızda açık tutun:

1. Sayfa türü doğru mu?
2. Dönem ve grup doğru mu?
3. "Ödenecek", "Ödenen" ve "Kesinti" tutarları Medula'daki doğru sütunlardan mı okundu?
4. Satır sayısı ve toplamlar aynı mı? Birden çok sayfa süren listenin bütün sayfalarını gönderip birlikte önizleyin.
5. Ek faturanın artı ya da eksi işareti doğru mu?
6. Bir faturayı açıp bütün alanlarını karşılaştırın.

Yanlış bir şey görürseniz kaydetmeyin ve faturayı elle ekleyin.

## 5. Günlük kullanım

- **Dönem kapanınca:** SGK Dönem Kapanışı ekranı fatura taslaklarını oluşturmayı önerir. C grubu ve özel gruplar kayıtlardan ayrılamadığı için "Diğer" altında görünür. Taslak alacak sayılmaz. Faturayı teslim edince **Teslim edildi** yapın.
- **Beklenen ödeme:** Reçete toplamından ödenecek tutara giden her adım ayrı satırdadır. Satırın adına basınca dayandığı fatura, kesinti ya da reçeteler açılır.
- **Kesintiler:** Tür, neden, reçete ve tutarı gösterir. İtiraz durumunu buradan işaretleyin. SGK parayı geri öderse **Geri ödeme geldi** düğmesiyle aynı kesintiye yazın.
- **Para gelince:** Banka Mutabakatı ekranında gelen hareketin yanındaki **SGK ödemesi** düğmesine basın. Tutara uyan birden çok fatura seçeneği varsa program seçim yapmaz, siz seçersiniz.
- **Eksi ek fatura:** Aynı ödemede eksi tutar olarak seçin ya da Ödemeler sekmesinde **Mahsup kaydı** oluşturun.
- **Fark raporu:** Beklenen ile ödenen arasındaki farkı kesinti, geri ödenmesi beklenen ve açıklanamayan olarak ayırır. Açıklanamayan tutar için program neden tahmin etmez.

Kesinti, fark, alacak ve takvim listelerini muhasebeciniz için PDF, Excel ya da CSV olarak indirebilirsiniz.

## 6. Muhasebeye etkisi

SGK faturası, ödemesi ve kesintisi ciroya ya da kâra eklenmez; satışlar zaten satış anında sayılır. Muhasebe özetinde ve aylık raporda ayrı bilgi satırlarıdır. Kesintinin nasıl muhasebeleştirileceğini muhasebecinize sorun.
