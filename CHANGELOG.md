# Değişiklik Günlüğü

Bu proje [Semantic Versioning](https://semver.org/lang/tr/) benzeri bir
sürümleme kullanır (MAJOR.MINOR.PATCH). Sürüm numarası `eczane_etiket/__init__.py`
içindeki `__version__` değişkeninde tutulur ve uygulama içinde "Hakkında"
penceresinde gösterilir.

## [1.14.167]

### Fatura

- Faturada kutu adedi yazmasa bile marka ve dozu ilaç listesinde yalnız bir ürüne uyan satır artık kendiliğinden bağlanıyor; uyarılarda "kutuyla karşılaştırın" yazar.
- Stoğa alınan her faturadaki PSF artık programın fiyat listesine de işleniyor; sonraki faturalarda fiyat ve ürün daha kolay bulunuyor. Fiyat listesi yüklenince bekleyen faturalar kendiliğinden yeniden deneniyor.
- Listede aynı ilacın birden çok kutusu varken internetten bulunan barkodla yanlış kutunun seçilmesi önlendi. Fiyat listesi yüklü değilse fatura bunu söylüyor.

## [1.14.166]

- Telefonda yeni sipariş penceresinde sipariş adedi yana kaydırmadan görünür.
- Yan pencere açılınca müşteri ve ürün listesi kendiliğinden açılıp diğer kutuları örtmez; kutuya tıklayınca açılır.
- Etkileşim seviyesi tek satırda kalır; İlaç Kartı, SUT / ICD-10, Ürünler, Kasa ve Çek / Senet ekranlarında kesilen yazılar düzeldi.
- SGK Dönem Kapanışı'nda reçete başlığı üstteki satırdan ayrıldı.
- Telefondaki sayfa eski kalsa bile gönderilen fatura kendiliğinden onaylanıp stoğa girer; "Kendiliğinden onayla" kutusu kapatılırsa bekler.
- Adı eksik yazılan ürün, liste fiyatı faturadaki PSF ile aynı olan tek ürünse kendiliğinden eşleşir.
- Birim de ürün eşleşmesi de eksikse ekranda iki neden birlikte yazar. Önceki sürümde bekleyen faturalar güncellemeden sonra bir kez daha denenir.
- Ekran kilidi tamamen kaldırıldı: program ne kendiliğinden ne kısayolla kilitlenir, kullanırken yeniden şifre istemez. Oturum süresi değişmedi.

## [1.14.165]

- Ekranlar yenilendi: sayfa açılınca önce kayıtlar görünür, yeni kayıt formları sağdan açılan pencerede durur.
- Yazı kutuları belirginleşti, göstergeler tek şeritte toplandı, uzun açıklamalar "Nasıl kullanılır?" altına alındı.
- İkinci menü satırı sade: az kullanılan sayfalar "Diğer sayfalar" altında.

## [1.14.164]

- Hesaplamalar: sonuçlar artık üst üste binmiyor, çocuk dozu ve "kaç gün yeter" sonuçlarının tamamı okunuyor.
- Arama kutularındaki ipucu yazıları ve uzun seçenekler kesilmiyor.
- Müşteriler listesi sayfanın tamamını kullanıyor; Stok Analizi'nde tutarlar tek satırda, kutular aynı hizada.
- Alış kokpiti, SGK Dönem Kapanışı ve Raf Etiketleri ekranlarındaki boşluk, düğme ve hizalama kusurları düzeltildi.

## [1.14.163]

- Ekran artık boşta kalınca kendiliğinden kilitlenmiyor. İsteyen Görünüm Ayarları bölümünden süre seçebilir ya da menüden elle kilitleyebilir.
- Sorunsuz okunan fatura artık onay beklemeden kendiliğinden onaylanır ve stoğa girer. İstenmezse Faturalar > Ekle bölümünden ya da telefonda seçeneklerden kapatılabilir.
- Faturadaki tedarikçinin kartı yoksa vergi numarasıyla kendiliğinden açılır.
- Katalogda olmayan ürünün barkodu önce ilaç listesinden, bulunamazsa internetten aranır ve ürün kartı açılır. İnternetten bulunan barkodu ilk kutuyu okutarak doğrulayın.
- Faturada birim yazmıyorsa kutu sayılır; koli olabilecek satırlarda yine sorulur.
- "Bekleyen ödemeler" kutusunun yerine bu ayki peşin ve haftalık alış toplamları geldi.
- Açık kalan süzgeç yüzünden fatura listesinin boş görünmesi düzeltildi.
- Fotoğrafta bir tutar ya da numara tam net değilse, faturanın kendi hesabı kuruşu kuruşuna tutuyorsa fatura artık bekletilmez; not olarak yazılır. Biraz silik fatura tarihi, yılı fatura numarasıyla uyuyorsa ve son 60 gün içindeyse kabul edilir.
- Kartında ödeme şekli haftalık seçilen deponun faturası, üstünde vade yazsa da haftalık toplama girer.
- Fatura ayrıntısındaki satır düğmeleri tek "Satır araçları" menüsünde toplandı; ödeme takviminde boş haftalar tek satıra indi.
- Ay sonu alış raporunun PDF ve Excel dosyaları baştan düzenlendi: başta ana rakamlar, ardından tarihi, numarası, ödeme şekli, vadesi ve KDV’siyle tek tek fatura listesi, tedarikçi toplamları ve KDV dökümü yer alıyor.
- Ayrıntılı PDF ve Excel her faturanın ürünlerini de gösteriyor; onaylanmamış ya da iptal edilmiş faturalar nedeniyle birlikte ayrı listede duruyor, ay boşsa önceki ayın toplamı yazıyor.

### Fatura

- Ay sonu raporu sadeleşti: alış, KDV, ödeme ve borç büyük rakamlarla en üstte, bakılması gereken kayıtlar hemen altında. Dökümler tıklayınca açılıyor, bütün dosyalar tek "İndir" düğmesinde.
- Alış Faturaları'nda sekmeler ile "Görünüm" seçimi artık aynı sırada.

## [1.14.162]

- Ekran artık boşta kalınca kendiliğinden kilitlenmiyor. İsteyen Görünüm Ayarları bölümünden süre seçebilir ya da menüden elle kilitleyebilir.

## [1.14.161]

- Fatura: yapay zekânın yanlış okuduğu tedarikçi vergi numarası artık faturaya girmiyor; kayıtlı tedarikçiye uyuyorsa kendisi düzeltiyor. Fotoğrafta net olmayan vade, tarih ve tutar için kâğıtla karşılaştırmanızı söylüyor.
- Fatura: depo fiyatı artık perakende satış fiyatı (PSF) yerine yazılmıyor; birim fiyat her depoda iskonto öncesi fiyattan alınıyor.

## [1.14.160]

- Yılın ilk aylarında “geçen sene aralıkta ne sattık” ya da “Aralık 2026 cirosu” yazınca asistan artık satış toplamını gösterir.
- Fatura listesi açılırken sunucuya daha az istek gider; iki sekmede çalışırken sayfa daha rahat açılır.
- Tarihi okunamayan fatura, ayın ilk günü gece yarısından sonra yüklenirse artık geçen aya değil doğru aya yazılıyor.

## [1.14.159]

- Asistan yönetici hesabında tam yetkiyle çalışır: yazdığınız değişikliği (fiyat, stok, ödeme, gider, satış iptali gibi) sormadan yapar, sonucunu yazar. Çoğu “geri al” yazarak geri alınır.
- Yapay zekâ anahtarı bağlıysa serbest sohbet açık gelir; daha önce kapattıysanız kapalı kalır.
- Eczacı ve kasiyer hesaplarında ve olağan dışı değerlerde onay kartı yine çıkar. Yetkiyi Sistem → Yapay zekâ sayfasındaki “Asistanın yetkisi” ile değiştirebilirsiniz.
- Program 29.746 ürünlük barkod ve ad listesiyle gelir; internet olmadan da aranır. Stok sayfasında ve telefondaki Ürünler ekranında eczanede kayıtlı olmayan ilaç da çıkar, bilgisayarda tek tıkla kataloğa eklenir.
- Faturada adı okunan ilaç listede daha hızlı bulunur. "Ürün seç" penceresinde ve telefondaki eşleştirmede listeden seçilen ürünün adı ve barkodu kendiliğinden yazılır.
- TİTCK'nin resmî ilaç listesi (firma, ATC, reçete türü) arkada haftada bir yenilenir. Satış fiyatı, yüklediğiniz fiyat listesinde varsa görünür; bu listede fiyat yoktur.
- Büyük harfle "CORASPIN" diye kayıtlı ürün, "coraspin" yazınca bulunmuyordu; stok, satış ve fatura aramalarında artık bulunur.

### Fatura

- Yapay zekâ anahtarı bağlıysa fatura fotoğraflarını yapay zekâ kendiliğinden okur; Sistem'de kutu işaretlemek gerekmez. Fotoğraf olduğu gibi gider: üstündeki TC, ad, adres ve telefon da yapay zekâ hizmetine ulaşır.
- İstemeyen eczane Sistem → Yapay zekâ bölümünde "Kişisel bilgileri karartarak" ya da "Bilgisayar okusun" seçeneğini kaydeder. Daha önce kapatılmış izin kapalı kalır.
- Yapay zekâ okuyamazsa ya da sonucu kaydedilemezse faturayı bilgisayar okur.
- “Fotoğrafı olduğu gibi gönder” seçiliyken faturanın yapay zekâya hiç gitmemesi düzeltildi. Taksitli faturada vade olarak en erken tarih alınır.

## [1.14.158]

- Stok ekranındaki "Diğer" adlı düğmeler açtıkları şeye göre adlandırıldı; kasa kapanışı ve raporlarda seçili gün GG.AA.YYYY olarak da yazar.
- Telefonda Günün kasası, İade ve Gün sonu ana sayfada ilk sırada; bildirim ve profil düğmeleri ekrandaki yazıyla aynı okunur.
- Üst menüde sayı rozeti sonradan gelince sekmeler ekran dışına taşmıyor; telefonda "Sil" düğmesine basmak kolaylaştı.
- "Yeni sürüm" düğmesi çıkınca üst çubuk hiçbir ekran genişliğinde taşmaz, düğmenin simgesi dar ekranda da görünür.

### Ana sayfa ve menü

- Ana sayfada her bölüm ayrı kartta, rakamlar ve yazılar daha büyük; hızlı işlemler üstte, satış olmayan günde boş grafikler yer kaplamaz.
- Üst menüde yeni "Fatura" sekmesi var: alış faturaları, mal kabul, alış kokpiti ve e-Arşiv orada toplandı.
- Ana sayfada bekleyen faturaya tıklanınca fatura açılır; dövizli fatura ve ödeme kendi parasıyla yazılır.

### Asistan

- Yapay zekâ anahtarı kabul edilmezse asistan susmaz: nedeni yazar ve bu bilgisayardaki kayıtlardan yanıtlar. Sistem sayfasında anahtarın nasıl girileceği adım adım yazar.

### Kasa

- Bekleyen sepet açılınca yalnız kendi müşterisi, ödeme türü, indirimi, reçetesi ve hediye çeki gelir; önceki sepetin çeki, doktoru, reçete tarihi ya da alınan nakdi kalmaz. Hasta TC saklanmaz, yeniden yazılır.
- Bekleyen sepetteki hediye çeki açılırken yeniden denetlenir. Artık geçerli değilse uygulanmaz ve kasada yazılır. Çekten düşen tutar ödeme özetinde hep görünür.
- "İptal et" ve hızlı satıştaki (F9) "Sepeti boşalt" müşteri ve ödeme türünü de temizler.
- Gider yazarken "Kasadan ödendi" işaretlenirse kasa çıkışı da aynı anda yazılır; gider düzeltilince ya da silinince çıkış da değişir, kapanmış günün kasasına dokunulmaz.

### Fatura ve satış

- Faturalar istenirse doğrudan yapay zekâya okutulur: Sistem → Yapay zekâ bölümünde "Fotoğrafı olduğu gibi gönder" açılınca bilgisayar önce kendisi okumaz ve beklemez. İnternet ya da anahtar sorununda bilgisayardaki okuma devreye girer. Bu seçenekte fotoğraftaki kişisel bilgiler maskelenmez; siz açmadıkça kapalıdır.
- Uzun faturada sütun başlıkları artık hep görünür, belge resmi satırların yanında daha büyüktür. Onayı neyin beklettiği Kaydet düğmesinin yanında adıyla yazar; genel indirimde satır toplamı ile ödenecek tutarın farkı açıklanır.
- Geri alınan mal kabul, geçmişte "Geri alındı" yazısı, tarihi ve nedeniyle görünür.
- Kasada ve hızlı satışta (F9) satışı bitiren düğmede ödeme türü ve tutar yazar; küçük ekranda da görünür.
- Fatura listesinde her satırda "Sil" düğmesi var: önce sorar, sonra faturayı fotoğraflarıyla siler. Stoğa ya da tedarikçi borcuna işlenmiş faturada düğme çıkmaz.
- Fatura satırında miktar ve tutar varken birim fiyat boşsa program tutarı miktara bölüp fiyatı doldurur. Sizin yazdığınız fiyata dokunmaz.
- "Onaylayınca tüm ürünleri stoğa ekle" işaretliyken bir satırın miktarı boşsa fatura onaylanmadan önce hangi satır olduğu söylenir; miktarı yazabilir ya da stoğa almadan onaylayabilirsiniz.
- Faturadaki ürün katalogda yoksa "Yeni ürün" bölümü barkodu resmî ilaç listesinden, satış fiyatını yüklediğiniz fiyat listesinden kendisi doldurur. Birden çok olası ürün varsa size seçtirir. Listeler yüklü değilse aynı pencereden bir kez yüklenir.

## [1.14.157]

### Fatura

- Dövizli fatura bilgisayarda ve telefonda kendi para birimiyle yazılır; farklı para birimleri toplanmaz.
- "Ödenmemiş" listesinde her faturanın ve listenin kalan borcu yazar; telefonda borca işlenenler ve henüz işlenmeyenler ayrı durur.
- Açık fatura listesi başka cihazdan gelen faturayı kendiliğinden gösterir; kaydedilmemiş düzeltme varken eski kontrol sonucu gösterilmez.

### Satış

- Hızlı satıştan (F9) "Tam kasada aç" deyince sepet eksiksiz geçiyor: adetler, okutulan kutular, kullanım notu, ödeme türü, müşteri ve reçete bilgisi. Kasada yarım bir sepet varsa üstüne yazılmıyor, önce soruluyor.
- Telefonda bağlantı yokken yapılan satış sonradan kabul edilmezse açık pencere "Bu satış kaydedilmedi" diyor, eski ve yeni tutarı gösteriyor; "Müşteriden alınacak nakit" yazısı kalkıyor.
- Müşteri listeleri artık adres, TC ve sağlık notunu taşımıyor; bunlar yalnız müşterinin kartı açılınca geliyor. Telefonda veresiye borçluları sayfa sayfa geliyor, çok borçlu olunca da hızlı açılıyor.
- Kasada yarım sepet varken ürün kartından "Sepete ekle" deyince ürün hemen o sepete giriyor; eskiden bekleyip sonraki satışın sepetine düşebiliyordu.
- Satıştaki öneriler geri çağrılan partiyi artık göstermiyor: "önce bunu verin" ve indirim bilgisinde, Akıllı Öneriler'de, "birlikte önerin" listesinde, miadı yaklaşan parti bildiriminde ve reçete kontrolündeki "önce bu parti verilir" uyarısında yer almıyor. Stokta yalnız geri çağrılan parti kaldıysa "Ayırın, satmayın" yazıyor.
- Aynı etken madde yazan başka ürün için "muadil, önce bunu verin" yazılmıyor ve ürün tek dokunuşla sepete eklenmiyor. "Karşılaştır" iki ürünü yan yana açıyor; doz ve biçime bakıp "Değiştir" ya da "Ayrıca ekle" seçiliyor.
- "Değiştir" eski satırın adedini taşıyor (kutu yetmiyorsa sepet değişmiyor); aynı etken madde listelerinde yalnız geri çağrılan ya da tarihi geçmiş kutusu kalan ürün eklenmeye sunulmuyor.

### Ciro ve raporlar

- Ciro artık her ekranda aynı kurala göre hesaplanır: satışlardan iadeler düşülür, iptal edilen satış sayılmaz. İade, alındığı günün cirosundan düşer. Ana sayfa, raporlar, telefon, X raporu ve asistan aynı dönem için aynı tutarı gösterir; asistana "bugünkü net satış nedir" diye sorunca satış, iade ve ciro birlikte yazılır. İadesi olan günlerde bazı ekranlardaki rakam eskisinden düşük görünebilir; satış kayıtlarınız ve kapanmış kasalarınız değişmez.
- Nakit ve kartla bölünmüş satışın iadesinde ne kadarının nakit, ne kadarının karta geri verileceği iade ekranında ve iade fişinde kuruşu kuruşuna yazılır; indirimli fiş tamamen iade edilince her ürünün cirosu tam 0,00 kalır. Kasa ekranında veresiye satış, tahsilat ve müşteriye verilen nakit iade ayrı satırlarda görünür.
- Alış fiyatı girilmemiş ürünün satışı artık tam kâr gibi görünmez: kâra katılmaz, raporlarda "Maliyeti eksik satış" olarak sayılır.

## [1.14.156]

### Satış

- Bilgisayarda satış ve hızlı satış: ekrandaki tutar değiştiyse (örneğin fiyat güncellendiyse) satış kaydedilmez; eski ve yeni tutar gösterilir, kontrol edip yeniden tamamlarsınız.
- Hızlı satış da ciddi etkileşim, alerji ve hasta uyarılarında artık onayınızı soruyor.
- Nakitte yazdığınız alınan tutar toplamdan azsa satış durur ve eksik tutar yazılır.
- Sepette kayıtlı ciddi bir uyarı varsa satış, açıkça onaylanmadan kaydedilmiyor; kimin ne zaman onayladığı satışla birlikte saklanıyor. Onay sorulmadan "onay gerekir" yazısı çıkarsa uygulamayı yenileyin. Orta ve hafif uyarılar satışı durdurmuyor.
- Ürün kartında alış fiyatı boşsa satışın maliyeti, satılan kutunun stoğa giriş maliyetinden alınıyor; kâr olduğundan yüksek görünmüyor. Eski satışlar değişmiyor.
- Telefonda indirim yazılınca toplam hemen değişiyor; ekranda görünen tutar ile fiş aynı oluyor. Fiyat arada değiştiyse satış yapılmıyor, eski ve yeni tutar gösteriliyor; sepet durduğu gibi kalıyor.
- Telefonda kayıtlı ciddi bir uyarı varsa satıştan önce soruluyor. Bağlantı yokken yapılmış satış durdurulmuyor; gönderilince uyarı ekrana geliyor ve görevlere düşüyor.
- Veresiye borcu olanlar telefonda numaranın her yazılışıyla ve son dört haneyle de bulunuyor.

## [1.14.155]

### Fatura

- Faturadaki ürün adı barkodun ürünüyle açıkça farklıysa (başka ürün, doz, form ya da ambalaj) fatura kendiliğinden stoğa girmiyor. Doğruysa bir kez işaretlemeniz yeterli; aynı depo aynı adı ve barkodu yine gönderirse sorulmaz.
- Faturada yazan koli içeriği kayıtlı olandan farklıysa ya da kutu maliyeti beklenenden çok uzaksa ürün stoğa alınmadan önce kolide kaç kutu olduğu yeniden soruluyor.
- Birden çok "Vade Tarihi" ya da "Son Ödeme Tarihi" yazan taksitli faturada (fotoğraf ya da e-Fatura) artık en erken ödeme günü yazılıyor; bütün taksitler uyarıda gösteriliyor.
- Bilgisayarda okunan faturayı kendiliğinden stoğa ekleme artık kapalı başlıyor. Açarsanız seçiminiz o bilgisayarda hatırlanıyor.
- Faturayı elle onaylarken "stoğa ekle" işaretini kaldırırsanız, sonraki faturalarda da kaldırılmış geliyor.
- Kendiliğinden onaylanan faturada "Otomatik onaylandı" yazıyor ve faturayı yükleyen kişi ayrıca gösteriliyor.

### Satış

- Son kullanma tarihi geçmiş kutu okutulursa bilgisayarda da telefonda da satılmıyor; "önce bunu verin" önerisi tarihi geçmiş partiyi artık göstermiyor. Bağlantı yokken satılmış böyle bir kutu kaydediliyor ve görevlere uyarı düşüyor.
- Telefon her kutunun karekodunu saklıyor: aynı kutu sepete ikinci kez girmiyor, daha önce satılmış kutu uyarı veriyor. Bağlantı yokken de karekod okutulabiliyor; iki kutudan biri çıkarılırken hangisi olduğu soruluyor.
- Telefonda okunan faturayı kendiliğinden stoğa ekleme siz işaretleyene kadar kapalı; seçiminiz o telefonda hatırlanıyor.

## [1.14.154]

### Fatura

- Sağ kenarı kesik basılmış depo fişlerinde "720," gibi yarım tutarlar artık 720,00 sayılmıyor. Eksik kuruş fişteki diğer tutarlarla doğrulanabiliyorsa tamamlanıyor, doğrulanamıyorsa boş bırakılıp söyleniyor.
- Bulanık çekilmiş fatura fotoğrafı telefonda fark ediliyor ve göndermeden önce soruluyor.
- İskontosu birim fiyatın içinde yazılan faturalarda miktar düzeltilince, toplamlar satırlardan doldurulunca ya da son alış fiyatı önerilince iskonto ikinci kez düşülmüyor. Bu satırlar için çıkan yanlış uyarı da kalktı.
- "KOLİ(12)" gibi sayılı birimler koli olarak tanınıyor; kutu adedi soruluyor.
- Onayladığınız fatura bir gün ileri tarihliyse stok bekletilmiyor.
- Fişteki numarayla kaydedilen bir fatura e-Fatura numarasıyla yeniden gelirse kendiliğinden stoğa girmiyor, önce size soruluyor.
- Depo fişinde miktar × fiyat yazılı tutarı vermiyorsa yanlış okunan miktar artık alınmıyor. Doğrusu fişin kendi hesabından kesin çıkıyorsa uyarıyla yazılıyor, çıkmıyorsa boş bırakılıp söyleniyor.
- "10 2" ya da "10+2" biçiminde yazılan mal fazlası okunuyor; kesin okunamazsa boş bırakılıp soruluyor.
- "Genel Toplam" yazan fişlerde KDV hariç toplam doğru okunuyor.
- "05022027" ve "05.02.27" gibi vadeler okunuyor, okunamayan vade söyleniyor. Taksitli faturada en erken ödeme günü yazılıyor, bütün taksitler uyarıda gösteriliyor.
- O harfi ya da boşlukla bozuk okunan e-Fatura numarası düzeltiliyor; düzeltilemezse fişteki numaranın alındığı söyleniyor.
- Başlık sözcükleri bitişik okunan fişlerde satırlar boş kalmıyor.
- Toplam iskonto yazılıp "KDV hariç" boş bırakılan faturada iskonto artık stok maliyetine işleniyor. Faturadaki tutarlardan anlaşılamıyorsa onaydan önce soruluyor.
- Fatura tarihi düzeltilince kendiliğinden hesaplanmış vade de yeni tarihe göre değişiyor. Elle yazılan ya da belgede yazan vade aynı kalıyor. Vade fatura tarihinden önceyse onaydan önce işaretlenmesi gerekiyor.
- Fatura satırında bağlı ürünün adı görünüyor ve "Değiştir" ile düzeltilebiliyor. Adı satıra benzemeyen ürün seçilince bağlamadan önce bir kez soruluyor (bilgisayar ve telefon).
- Aynı depodan aynı tarih ve tutarda başka numaralı fatura varsa onaydan önce işaretlenmesi gerekiyor.
- Yeni eklenen satırda kaydetmeden "Ürün seç" kullanılabiliyor. "Okunamadı" sayısına "Elle girilecek" yazan fotoğraflar da giriyor.
- Telefonda tedarikçi seçilince dolan vergi numarasının üstüne yazılan numara artık sona eklenmiyor, yerine geçiyor.

## [1.14.153]

### Müşteri

- Eski programdan yanlış gelen açılış borcu artık düzeltilebiliyor. Yönetici, Veresiye Defteri'nde müşterinin hesabını açıp "Açılış borcunu düzelt" düğmesine basar, doğru tutarı ve nedenini yazar. Kaydetmeden önce fark ve yeni borç gösterilir; eski satır silinmez, kasa ve tahsilat toplamları değişmez.
- Ödeme planında kalan taksitler yeni borçtan fazla olacaksa program önce planın iptal edilmesini ister; planı kendiliğinden değiştirmez.
- İadede süresi dolmuş ya da iptal edilmiş çekin yerine verilen yeni hediye çekinin süresiz olduğu artık iade sonucunda, çek listesinde ve yazdırılan çekte yazıyor.
- Yazdırılan hediye çeki boş kâğıt çıkıyordu; düzeltildi.
- Bir tahsilat geri alındıktan sonra planda kalan taksitler borçtan fazlaysa hesap penceresi bunu söylüyor.

### Kasa

- Kasiyerin elle yazdığı kasa çıkışlarına günlük sınır geldi (başlangıçta 500 TL). Aynı gün yazdıkları toplanır; daha fazlasını eczacı ya da yönetici kaydeder. Sınırı Kullanıcılar sayfasındaki "Yetki Ayarları"ndan değiştirebilirsiniz.
- İki adımlı girişi açarken yazdığınız kod artık girişte ikinci kez kabul edilmiyor. Uygulamada yeni kod çıkınca onu yazın.

## [1.14.152]

### Müşteri

- Kartlar birleştirildikten sonra eski bir tahsilat geri alınınca ödeme planı da o kadar yeniden açılıyor; ödenmiş taksitler planda görünmeye devam ediyor. Öbür kartın eski ödemeleri plana sayılmıyor.
- Ürünün reçeteli bilgisi satıştan sonra değişse bile iadede tam o satışta kazanılan puan geri alınıyor. Bu, güncellemeden sonraki satışlarda geçerlidir.

### Stok

- Etiketler: ürün seçiliyken açılmayan bağlantı artık nedenini söylüyor; etiket adedi kutusunda yazan sayı basılan sayıyla aynı.
- Mal Kabul: faturadakinden fazla kutu yazılınca ne yapılacağı da söyleniyor.

## [1.14.151]

### Fatura

- Fotoğrafta mal fazlası (MF) okunamayan satır artık "?" ile gösteriliyor; bilgisayarda ve telefonda siz işaretlemeden fatura onaylanmıyor, Mal Kabul ekranında da uyarı duruyor. Buradaki rakam güvenle okunamadığında da (örneğin kalemle konmuş bir işaretse) aynı soru çıkıyor. Miktarı boş kalan ücretli satır stoğa alınmıyor.
- 1 kolinin kaç kutu olduğu yalnız yazıldığı fatura ve satır stoğa alınınca hatırlanıyor; stoğa alınmış satırda değiştirilemiyor, başka faturada kendiliğinden çıkmıyor.
- Çoklu yüklemede açılan taslaklar "1. fatura, 2. fatura" diye sıralanıyor, kayıt numarası ayrıca yazıyor. Diskte eski bir klasör kaldığında fatura kaydı artık hata vermiyor. Tarihi 31 günden daha ileride olan fatura onaydan önce ayrıca soruluyor.

### Kasa ve iade

- Kasada art arda hızlı barkod okutulunca satışın kaydedilmemesi giderildi. Sepet doluyken sayfa yenilenirse program önce soruyor, satış bekletilirken yazılan not artık kaybolmuyor.
- Hediye çekiyle ödenmiş satışın iadesinde ve iptalinde çekin payını nasıl vereceğinizi siz seçiyorsunuz: hediye çeki ya da nakit. Süresi dolmuş veya iptal edilmiş çekin yerine yeni çek açılıyor; nakit verilen tutar kasa kapanışında ayrı satırda görünüyor.
- Sayım sürerken telefonda stok yerinde anlamsız yazılar yerine "Sayım sürüyor" görünüyor. Aktarım geri alınınca devir bakiyesiyle kalan tedarikçi ve müşteri sayısı ile toplam bakiye gösteriliyor.
- Hızlı satış penceresi kapanır kapanmaz basılan kasa kısayolları (Ctrl+Enter, F tuşları) ve okutulan barkod artık yutulmuyor.

## [1.14.150]

- Müşteri aramada ad ile telefonun bir parçası, numara boşluklu ya da +90 ile kayıtlı olsa da bulunuyor; ada göre sıralama Türk alfabesine uyuyor.
- Otomatik sipariş listesinde depo seçince grup işaretleniyor ve grup toplamı adetle birlikte güncelleniyor; asistan "bu yıl en çok satan ürün" sorusuna ürün listesi veriyor.
- Telefondaki kasa ekranlarında ve X raporunda birbirine benzeyen rakamların etiketi neyi içerdiğini söylüyor.
- İki müşteri kartının ikisinde de bitmemiş ödeme planı varsa kartlar birleştirilmiyor, önce birinin planını kapatmanız isteniyor; eski kayıtlarda iki planı kalan müşteride planların ikisi de görünüyor ve bir ödeme iki plana birden sayılmıyor.
- Kısmi iadede geri alınan puan, iade edilen ürünlerin gerçekten kazandırdığı puana eşit; özel sigortalı satışta büyük "Tahsil edilecek" kutusu hastanın ödeyeceği tutarı gösteriyor, kurum ödemesi alacaktan fazlaysa program soruyor.
- Telefonda borçtan fazla tahsilat gönderilmeden uyarılıyor, tahsilattan sonra borç listesi yenileniyor ve sayımdaki kontrol kaydı telefondan çözülebiliyor; ürün dosyası önizlemesi satış fiyatı 0 olan ürünleri gösteriyor.

### Fatura

- Fotoğraftan okunan faturada mal fazlası hücresi basılı olduğu hâlde okunamadıysa satır işaretleniyor ve fatura kendiliğinden stoğa girmiyor; küsuratlı kutu adedi, yarım okunan fatura numarası ve KDV dahil olabilecek fiyatlar için de uyarı çıkıyor.
- Koli ve paketteki kutu adedi yalnız stok girişi kaydedilince hatırlanıyor, o giriş geri alınınca siliniyor; hatırlanan adet fatura satırında "1 koli = 12 kutu, önceki kayıttan" diye yazıyor.
- Kilitli döneme elle fatura girilemiyor; telefonda kilitli dönemdeki faturanın onay düğmesi kapalı duruyor ve nedeni yazıyor.

## [1.14.149]

### Fatura

- Kilitli dönemdeki fatura nedenini listede ve ayrıntıda yazıyor; elle girişte kilitli tarih uyarılıyor. Onaylanmış faturada kontrol bekleyen alan uyarısı artık görünmüyor.
- Bilgisayarda iki ayrı faturanın sayfaları birlikte yüklenirse uyarı çıkıyor; telefonda daha önce yüklenmiş fotoğraf taslaktan siliniyor.
- Telefonda koli ya da paket yazan satırda kutu adedi soruluyor; tarihi okunamayan faturada yükleme günü fatura tarihi gibi gösterilmiyor.
- Mal fazlası, adet, fiyat ya da tutar hücresi okunamayan satır artık kaybolmuyor; okunamayan yer boş bırakılıp uyarı veriliyor ve fatura kendiliğinden stoğa girmiyor.
- Ürün adının sonundaki "TB", "TOZ" gibi kısaltmalar adet ya da mal fazlası sayılmıyor; koli ve paket birimleri tanınıyor.
- Birim fiyatı KDV dahil yazılan faturada fiyatlar, belge toplamları doğruluyorsa KDV hariç kaydediliyor; doğrulamıyorsa uyarı veriliyor.
- Çözünürlüğü düşük fotoğrafta fatura numarası ve tarihi kontrol için işaretleniyor; e-Faturadaki birim kodları Türkçe adıyla görünüyor.

### Kasa ve raporlar

- Haftalık satış raporu yılbaşı haftasını artık tek satırda ve pazartesi – pazar tarihleriyle gösteriyor.
- İadede nakit geri verildiyse kasa özeti, X raporu ve gün sonunda veresiye tutarının yanında "iadede verilen nakit dahil" yazıyor.
- Dışa aktarılan ürün dosyası değiştirilmeden geri yüklenince artık hiçbir ürün değişmiyor.
- Ocak–Mart aylarında asistan "bu yıl" sorularını yanıtlıyor; müşteri aramasında ad ve telefon birlikte yazılabiliyor.

## [1.14.148]

### Fatura

- Aynı faturanın borcu daha önce elle yazıldıysa program ikinci kez borç yazmadan önce soruyor.
- Koliyle gelen üründe kutu maliyeti doğru hesaplanıyor; kilitli dönemdeki ve hâlâ okunan faturalar yanlışlıkla değiştirilemiyor.
- Bilgisayarın belleği yetmediği için okunamayan fatura kendiliğinden yeniden deneniyor.
- "10+5+5" gibi art arda iskontolar tam hesaplanıyor; KDV tutarı artık satır tutarı sanılmıyor.
- Satırdaki sıra numarası ürün adına karışmıyor; emin olunamayan sayı uydurulmuyor, uyarıyla boş bırakılıyor.

### Müşteri ve mesajlar

- Müşteri, Türkçe harf kullanmadan ya da telefonu farklı biçimde yazılarak da bulunuyor; borç listesinde telefonla arama yapılabiliyor.
- Gitmeyen mesaj artık "gönderildi" görünmüyor.

### Sayım

- ÜTS stok dosyasında aynı ürün ve seri numarası için farklı lot veya son kullanma tarihi varsa dosya reddedilir; önceki geçerli karşılaştırma korunur. Birebir tekrarlanan kayıtlar yine tek kutu sayılır.

### Kasa ve raporlar

- Borcu ödenmiş veresiye satışın iadesinde müşteriye nakit verilecek tutar gösteriliyor ve kasadan düşülüyor.
- Ürün tipi raporu iadeleri düşüyor; gün sonu e-postasında çekmecede olması gereken nakit de yazıyor.

## [1.14.147]

### Asistan

- Gider sorularında dönem toplamı, tutar, kayıt sayısı ve tek son kayıt ayrılıyor. “Son hafta” son 7 günü kapsıyor; “son günlerde” için dönem soruluyor. “Son giderler” en yeni 10 kaydı tarih ve tutarla listeliyor.
- “Giden” gibi gerçek sözcükler gidere çevrilmiyor; “gder”, “gidr” ve “gier” yazımları tanınıyor.
- Soru işaretiyle biten not istekleri metni değiştirmeden onay kartı açıyor. Gerçek sorular, kararsızlık bildiren “not eklesem mi”, olumsuz ve koşullu istekler kayıt oluşturmuyor.

## [1.14.146]

### Telefon

- Telefonu Bağla ekranı, bilgisayarın ağı Ortak (Genel) ise bunu kablolu bağlantıda da söylüyor ve Özel yapma adımlarını gösteriyor. Eczam bu ayarı kendisi değiştirmez.
- Aynı ekranda bilgisayarın IP, MAC ve modem adresi görünüyor; adres değişebilecekse sabitleme adımları anlatılıyor.
- Telefon uygulaması, QR kodundaki bilgisayara ulaşamazsa olası sebepleri ve ne yapacağınızı sırayla gösteriyor.

## [1.14.145]

- "En büyük giderimiz ne", "bu ay en çok neye harcadık" sorularında asistan ayın toplamı yerine en büyük gider kaydını ve en çok harcanan türü söylüyor. "Gider geçen aya göre arttı mı" sorusunda iki dönemi ve farkı veriyor; ay bitmemişse iki ayın aynı güne kadar olan bölümünü karşılaştırıyor.
- "Not ekler misin: dolabı kontrol et" yazıldığında nota yalnız "dolabı kontrol et" yazılıyor. "Fiyatını 90 yapmaz mısın" ve "işin yoksa fiyatını 90 yap" cümlelerinde onay kartı açılıyor. Kayıtlı bir ürünün adı, cümlede bir kişiden söz edilmediği açıksa artık kişi adı sanılmıyor.
- Gece yarısından önce açılan ödeme, tahsilat, kasa, satış iptali ve tarihsiz gider kartları gece yarısından sonra onaylanırsa uygulanmıyor; asistan yeni kart açılmasını istiyor.

## [1.14.144]

- Fatura listesinde "stoğa neden alınmadı" bilgisi hazırlanırken kasa daha az bekliyor: bütün faturaların taranması artık küçük parçalara bölünüyor.

## [1.14.143]

### Düzeltildi

- Asistan "fiyatını 45 yapma" ya da "rafını değiştirmeyin" gibi olumsuz cümlelerde artık hiçbir kaydı değiştirmiyor. Tek cümlede iki ürün yazıldığında her biri için ayrı kart hazırlıyor, hangi sayının hangi ürüne ait olduğu belli değilse soruyor.
- "Yüzde 10 artır" ve "5 lira indir" gibi cümlelerde yeni fiyat kayıtlı fiyattan hesaplanıyor. Eski değerden çok uzak fiyat, tutar ve stok adetlerinde kartta uyarı çıkıyor.
- "Bin iki yüz elli" gibi yazıyla yazılan sayılar, "bu ay giderler", "kasada ne kadar var" ve "selçuğa ne sipariş verdik" gibi sorular anlaşılıyor. "Peki hedefe" ya da "pardon 6" gibi devam cümleleri önceki konuyu sürdürüyor.
- Satış iptalinde yazdığınız tutar ya da saat artık satış numarası sanılmıyor; satışı listeden siz seçiyorsunuz.
- "Augmentin reçeteli mi" sorusu artık ürün kartından yanıtlanıyor; önceden gizlilik uyarısı çıkıyordu.
- Tedarikçi telefonu değiştirilirken yeni numara onay kartında açık yazıyor ve işlem geri alınabiliyor.
- "Kampanyayı 5 artır" gibi yeni değeri belli olmayan kampanya ve hedef cümlelerinde asistan tahmin etmiyor, yeni değeri soruyor. Yeni bir değişiklik istendiğinde önceki onay kartı kapanıyor.
- Asistanda "yok boşver", "gerek yok kalsın" gibi cümleler bekleyen onay kartını gerçekten kapatıyor.
- Asistanla yapılan stok değişikliği geri alındığında partiler ve son kullanma tarihleri eski hâline dönüyor. Arada satış ya da başka hareket olduysa geri alma yapılmıyor, nedeni yazıyor.
- Başka bir şubenin adı geçen cümle artık kendi şubenize uygulanmıyor; asistan bunu yapamayacağını söylüyor ya da ne istediğinizi soruyor.
- "Patron onaylarsa", "belki" gibi koşullu cümlelerde, aynı bilgiye iki ayrı değer yazıldığında ve "geçen ay" gibi günü belli olmayan giderlerde asistan kart açmıyor, soruyor. "Ocak hedefi" gelecek ocak ayına yazılıyor.
- "5 aralık ile 15 aralık arası", "16.12.2026 cirosu", "geçen sene bugün", "yılbaşından beri" gibi tarihler; "masraf", "kirayı ödedik mi", "calpolden ne kadar kâr ettik", "son gelen fatura kimden" gibi sorular doğru kayıttan yanıtlanıyor. Nöbet listesi gelecek aydaki nöbetleri de gösteriyor.
- "İki kutu kırıldı", "sayımda 9 çıktı", "borcunun tamamını ödedi" ve "fiyatı 95 olsun dolorexin" gibi sıradan cümleler anlaşılıyor; fiyat ile stok tek cümlede yazıldığında iki kart çıkıyor. Asistanın yapamadığı işlerde hangi ekrana gideceğiniz yazıyor.
- Bekleyen onay kartı varken "hayır", "değiştirme kalsın", "fikrimi değiştirdim" gibi her vazgeçme sözü kartı kapatıyor. Asistan "değiştirmedim" dediğinde açık kart kalmıyor; onay yalnız karttaki düğmeyle veriliyor. "Onayla" ya da "tamam" yazarsanız kart açık kalıyor ve asistan düğmeye dokunmanızı söylüyor.
- "Dünkü kasayı kapat" ya da "dün 500 lira ödedik" gibi başka güne ait işler artık sessizce bugüne yazılmıyor; asistan bunu yapamayacağını söylüyor ya da günü soruyor. Gider yazdığınız güne işleniyor ve kartta tarihi görünüyor.
- "15 aralık – 4 aralık" gibi ters yazılan ve "ağustos ile kasım arası" gibi ay adıyla yazılan dönemler doğru hesaplanıyor. Takvimde olmayan tarih yazılırsa asistan başka bir dönemi göstermiyor, böyle bir tarih olmadığını söylüyor.
- "Patron tamam derse", "yeni liste çıkana kadar", "sayımdan sonra" gibi koşullu cümlelerde kart açılmıyor; "vaktin varsa", "kusura bakmazsan" gibi nezaket sözleri işi engellemiyor.
- Bir ürünü sorduğunuzda asistan bütün ürünlerin toplamını o ürünün rakamı gibi göstermiyor. "Bu ay ne kadar ödeme yaptık", "son fatura kaç lira", "bu gece nöbetçi kim", "pazar günü kim çalışıyor", "hangi ürünler indirimde" ve "fiyatı en yüksek ilaç" soruları yanıtlanıyor.
- Art arda yapılan stok değişiklikleri sondan başa doğru geri alınabiliyor; sıra bozulursa önce hangi işlemin geri alınacağı yazıyor.
- Asistanın bugüne yazdığı ödeme, tahsilat, kasa kapanışı ve satış iptali kartlarında artık "Tarih: bugün" satırı var. "05.12 tarihinde", "evvelsi akşam", "dünki kasa", "bayramda" gibi başka güne ait sözlerde bugüne kart açılmıyor; gider ise yazdığınız güne işleniyor, günü belli değilse soruluyor.
- "Kargo gideri bu ay", "dün giderimiz ne kadardı" gibi sorularda yalnız sorduğunuz tür ve gün hesaplanıyor. Ayrı hesaplanamayan bir gider ya da kişi sorulduğunda asistan bütün giderlerin toplamını göstermiyor, bunu söylüyor.
- "Fiyatını 105,50 yapar mısın", "lütfen", "1 kutu kırıldı stoktan düş" gibi cümlelerde onay kartı açılıyor. Sona eklenen "ama önce patron onaylasın" gibi koşullarda kart açılmıyor.
- Art arda "geri al" yazıldığında sıradaki işlem geri alınıyor; kalmadığında asistan bunu söylüyor.
- "Fiyatını 110 yapsak kârımız ne olur" gibi varsayım sorularında bugünkü kâr cevap gibi gösterilmiyor. "Bu ay calpol cirosu ne kadar" sorusu o ürünün cirosunu veriyor.
- Satış hedefinde iptal edilen satışlar artık gerçekleşen ciroya sayılmaz; rakam satış raporundaki iade düşülmüş ciroyla aynıdır.
- Asistanda bir bölümün okuma izni kapalıysa o bölümün bilgisi yanıtta, özette ve onay kartında da görünmez. Böyle bir bölümü okumadan hazırlanamayan işlem için kart açılmaz.
- Yapay zekâ hizmetinin önerdiği değişiklik kartı yalnız siz bir değişiklik istediğinizde açılır; soru sorduğunuzda açılmaz.
- Yapay zekâ hizmetinin yanıtında kayıtlarda bulunmayan sayı veya kişi adı, yapılmamış bir işlem için "yapıldı" sözü ya da bağlantı fark edilirse yanıt gösterilmez, yerine açıklama çıkar. Bu denetim her yanlışı yakalayamaz; önemli rakamı ilgili ekrandan kontrol edin.
- Kendinizin ya da bir yakınınızın sağlığıyla ilgili yazılan cümle yapay zekâ hizmetine gönderilmez. Kayıtlı bir kişinin yalnız ilk adı yazıldığında da ad gizlenir.
- Masaüstünde bağlantı bir kez kopunca asistanın Gönder düğmesi kapanmaz ve anahtar girilmemiş gibi görünmez; bağlantı uyarısı çıkar, yazınız kutuda kalır ve yeniden gönderebilirsiniz.
- Masaüstü asistan penceresinde mesajlara daha çok yer ayrıldı. Onaylanan işlemde "Yapıldı" bir kez yazar. Telefonda Onayla ve Vazgeç düğmeleri farklı görünür. Borçtan fazla ödemede kartta eksi borç yerine fazla ödeme tutarı yazar.
- Kayıtlı bir kişinin yalnız soyadı yazıldığında da ad yapay zekâ hizmetine gitmez.
- Deneme alanları birbirinden tam ayrıldı: asistan bir alanın ürün ve firma adlarını başka bir alanda kullanmaz.
- "Demir", "Kara", "Deniz" gibi sıradan bir sözcük olan soyadları da yapay zekâ hizmetine gitmiyor; söz ancak bir ürünü ya da firmayı anlattığı belliyse olduğu gibi kalıyor.
- Hediye çeki ve özel sigortayla ödenen satışın bir kısmı iade edilince kasada 1 kuruşluk hayali nakit farkı oluşuyordu; düzeltildi.
- Muhasebe CSV dosyalarında kuruşlu tutarlar artık virgülle yazılıyor; Excel 12.5 TL'yi tarih sanmıyor. PDF raporlarda uzun küsuratlı tutar görünmüyor.
- CSV ve PDF raporlarında (reçete, kontrollü ilaç, iade, karekod defteri, işlem kaydı) saatler 3 saat geri yazılıyordu; gece yarısından sonraki satış bir önceki güne düşüyordu. Dosyadaki saat artık ekrandakiyle aynı.
- Mal fazlalı ürün depoya iade edilince tutar artık alış tutarıyla kuruşu kuruşuna aynı; tamamı iade edilen faturadan borç ya da alacak artmıyor.
- Depoya iadede parti numarası yazılmamış ürün artık alındığı depoda ve alındığı fiyatla görünüyor; önceden aynı ürünün son alındığı depo ve son fiyatı kullanılıyordu.
- Bildirim balonu artık düğmelerin ve toplamların üstüne gelmiyor, aynı ileti üst üste yığılmıyor.
- Faturada satır sayısı başlığı, onaylı faturanın düğme ve uyarı yazıları ve mal kabul önizleme penceresi düzeltildi; iskonto ve fiyat farkı yüzdeleri virgülle yazılıyor.
- Kasa raporunda kapanıştan sonra satış olan günün kasa farkının yanında kısa bir açıklama gösteriliyor.
- Gece yarısından sonra açılan sipariş ve emanet, sipariş formunda ve emanet mutabakatında bir önceki günle yazılıyordu; düzeltildi.
- Gün sonu özetinde en çok satan ürünlerin tutarı artık sepet indirimi düşülmüş gerçek satış tutarıdır.
- Raf sayımının ikinci sayımında iki okutma arasında satış, iade ya da mal kabul olursa ürün artık "yeniden sayın" durumuna düşüyor ve ikinci sayım esas alınamıyor; önceden stok yanlış çıkabiliyordu. **2. Sayımı Yeniden Başlat** düğmesiyle ürün baştan sayılır.
- Sayım ekranındaki adet kutuları ekran okuyucuda artık ürün adıyla okunuyor.
- Karekodun sonundaki lot numarası içinde 21, 11, 15 ya da 17 geçince lot artık bölünmüyor. Önceden kod "okunamadı" diyebiliyor ya da aynı lottan ikinci kutu "zaten sayıldı" denip sayıma girmiyordu.
- Okuyucu alanların arasına ayırıcı koymuyorsa ve seri numarası kesin anlaşılamıyorsa kutu serisiz sayılır; tahmin edilen seri yüzünden sayımdan kutu düşmez. Böyle bir kutuyu iki kez okutursanız iki sayılır.
- Adedi elle yazılan tıbbi cihazlar ÜTS karşılaştırmasında ürün toplamından karşılaştırılır ve yanında "Lot okunmadı" yazar. Önceden adet aynı olsa bile eşleşmiyordu.
- ÜTS karşılaştırmasında yalnız büyük/küçük harfi farklı yazılmış lotlar eşleşir. Aynı üründe iki yazım birden varsa ayrı tutulur.
- Kontrollü ilaç defterinde geçmiş bir dönem seçilince bakiye sütunu yanlış çıkıyordu; artık o günkü gerçek stoğu gösteriyor.
- Stok sayımında henüz girilmemiş ikinci sayım artık 0 sayılmaz: satırda "-" görünür ve "2. Sayımı Esas Al" çıkmaz. Üstteki özet telefondan gelen sayımla birlikte yenilenir.
- Masaüstündeki okutma kutusu seri numarası olmayan tıbbi cihaz karekodunu telefondaki gibi sayar; sayım tablosunda cihazın lotu ve son kullanma tarihi görünür. İlaçta seri numarası yine zorunludur.
- Stok Analizi'nde satış adedinin yanında ciro ve brüt kâr da iadeler düşülmüş haliyle gösterilir; rakamlar Ürün kârı raporuyla aynıdır.
- Ürün kartında alış fiyatı boşsa kaydetmeden önce sorulur. Depoya İade gibi onay isteyen düğmelere çift tıklayınca onay penceresi artık kendiliğinden kapanmaz.
- Ana sayfadaki "Tahmini kâr" sepet indirimini düşmüyordu; indirimli satışta kâr olduğundan yüksek görünüyordu, düzeltildi.
- Ürün kârı raporunda adet artık iade edilen kutular düşülmüş halidir; dönemde yalnız iadesi olan ürün sıfır adetle ve "Yalnız iade" diye görünür.
- Kasa kapanışı sayfasına geri dönünce rakamlar yenilenir; yazdığınız sayım yerinde kalır.
- Kasada görünenden büyük bir depo ödemesini kasadan yazarken program önce onay ister.
- Kasası kapatılmış günün kasa hareketinde "Sil" düğmesi kapalıdır ve nedeni yazar.
- Veri taşımada büyük bir listenin önizlemesi ve "Kuru çalıştır" raporu hazırlanırken bütün kasalar donuyordu; hesap artık arka planda yapılıyor, satışlar beklemiyor.
- Rapor hazırlanırken sayfadan çıkılırsa hesap da durur.

### Asistan

- Asistan artık günlük dille ve yazım hatasıyla yazılan soruları anlar; stok, satış, kasa, fatura, borç, sipariş, gider, görev ve veresiye kayıtlarını ekranlardaki yetkinize göre okur.
- Ürün, fatura, sipariş, tedarikçi, gider, görev ve müşteri kayıtlarındaki günlük düzeltmeleri asistana yazabilirsiniz: eski ve yeni değer kartta görünür, siz onaylayınca yapılır; desteklenen işlemler geri alınabilir. Telefonda da çalışır.
- Yönetici, Ayarlar’da asistanın okuma ve değiştirme iznini rol ve bölüm bazında kapatabilir; “Küçük düzeltmeleri sormadan yap” ayarı kapalı gelir ve para, stok, silme işlemlerini kapsamaz.

### Fatura

- Fatura fotoğrafı hafif bulanıksa artık "biraz bulanık" uyarısı çıkar; isterseniz yine gönderebilirsiniz.
- Çok bulanık fotoğraflar da boş sayfayla karıştırılmadan bulanık olarak bildirilir.
- İade ve fiyat farkı belgesinde kaynak alış faturası artık kâğıtta yazan numarayla seçilir; iç kayıt numarası sorulmaz. Yalnız aynı tedarikçinin faturalarında aranır, bulunamazsa ya da birden çok fatura varsa ekranda yazar.
- KDV oranı boş satır yüzünden stoğa girmeyen faturada neden "toplam tutmuyor" yerine "KDV oranı boş" diye, satır numarasıyla yazılır.
- Telefondan gönderilemeyen fatura, bilgisayar yeniden açılınca kendiliğinden gönderilir; Wi-Fi'nin kopup gelmesi gerekmez. Yavaş ağda süren yükleme 90 saniyede kesilmez.
- Belgede iki farklı vade okunursa iki tarih de uyarıda yazılır. Tutarı fatura toplamına eşit olan vade satırındaki tarih alınır.
- Eczanenin ya da eczacının vergi/TC numarası tedarikçinin numarası olarak yazılmaz. Depo numarası "V.D." ve Mersis satırlarından okunur, emin olunamazsa boş kalır.
- İade faturası, başlığı firma unvanıyla aynı satırda olsa da iade olarak tanınır. Yalnız mal fazlası gelen satır kaybolmaz; "1.000" biçimindeki adet fiyat ve tutarla doğrulanınca okunur.
- Elle düzeltilen vade tarihi, fatura sonra başka bir alan için kaydedilince eski tarihe dönmez.
- Fatura satırında silinen tutar kutusu, yeni tutar yazılırken kendiliğinden dolmaz.

### Eklendi

- Tedarikçi hesabına aynı fatura numarasıyla elle ikinci kez borç yazılırken program artık soruyor; onay vermezseniz borç eklenmiyor.
- Stok sayımının sonucu tek rapor olarak PDF ya da Excel indirilebilir: özet, stok farkları ve tutarları, son kullanma tarihleri, sistemde olmayan ürünler, İTS ve ÜTS karşılaştırması, açık kontroller. Sayım bitmediyse rapora "kesin değil" yazılır; dosyası yüklenmemiş karşılaştırma sıfır değil, "yüklenmedi" diye görünür. Raporu yönetici ve eczacı alabilir.
- Stok sayımında tıbbi cihazlar yüklenen ÜTS stok dosyasıyla karşılaştırılabilir. Seri numarası varsa seriyle, yoksa lot ve adetle eşleşir; eksik, fazla, adedi ya da son kullanma tarihi farklı olanlar ayrı listelenir. ÜTS'ye bildirim gönderilmez.
- Karşılaştırma dosyasının sütunları başlıklarından bulunur; tanınmayan dosya, eksik sütun yazılarak reddedilir. ÜTS'den alınmış gerçek bir dosyayla henüz denenmedi.
- Tıbbi cihazlar İTS karşılaştırmasında artık "İTS'de yok" diye görünmez.
- Yüzdeyle toplu fiyat değişikliği artık sonuç penceresindeki "Geri al" düğmesiyle geri alınabiliyor; sonradan değişen fiyatlara ve geçmiş satışlara dokunulmuyor.
- Şifresini unutan tek yönetici, sunucunun kurulu olduğu bilgisayarda **Yönetici Şifresini Sıfırla** kısayoluyla tek kullanımlık şifre alabilir. İlk girişte yeni şifre belirlenir; bu yol ağdan ya da telefondan kullanılamaz.

### Veri taşıma

- Eski programdan aktarırken stok için üçüncü seçenek geldi: "Eczam'daki stok kalsın". Mevcut ürünlerin stoğu ve partileri değişmez, yeni ürünler dosyadaki stoğu alır.
- Access dosyasındaki tablolar artık sessizce gizlenmiyor; taranamayan SQL veritabanı ve açılamayan .mdf dosyası için ne yapılacağı ekranda yazıyor.
- İngilizce "Stock" başlıklı sütun stok olarak tanınıyor.

## [1.14.142]

### Düzeltildi

- Hediye çeki ve özel sigortayla ödenen satışın bir kısmı iade edilince kasada 1 kuruşluk hayali nakit farkı oluşuyordu; düzeltildi.
- Muhasebe CSV dosyalarında kuruşlu tutarlar artık virgülle yazılıyor; Excel 12.5 TL'yi tarih sanmıyor. PDF raporlarda uzun küsuratlı tutar görünmüyor.
- CSV ve PDF raporlarında (reçete, kontrollü ilaç, iade, karekod defteri, işlem kaydı) saatler 3 saat geri yazılıyordu; gece yarısından sonraki satış bir önceki güne düşüyordu. Dosyadaki saat artık ekrandakiyle aynı.
- Mal fazlalı ürün depoya iade edilince tutar artık alış tutarıyla kuruşu kuruşuna aynı; tamamı iade edilen faturadan borç ya da alacak artmıyor.
- Depoya iadede parti numarası yazılmamış ürün artık alındığı depoda ve alındığı fiyatla görünüyor; önceden aynı ürünün son alındığı depo ve son fiyatı kullanılıyordu.
- Gece yarısından sonra açılan sipariş ve emanet, sipariş formunda ve emanet mutabakatında bir önceki günle yazılıyordu; düzeltildi.
- Birim yazmayan basılı faturada artık her satıra tek tek birim yazmak gerekmiyor: onaylarken "Miktarlar kutu mu?" diye bir kez soruluyor, "Evet, hepsi kutu" deyince fatura onaylanıp stoğa giriyor. Bekleyen faturalarda aynı düğme nedenin yanında; birim fiyatı PSF'den yüksek satır koli olabileceği için kutu sayılmıyor.
- Gün sonu özetinde en çok satan ürünlerin tutarı artık sepet indirimi düşülmüş gerçek satış tutarıdır.
- Kontrollü ilaç defterinde geçmiş bir dönem seçilince bakiye sütunu yanlış çıkıyordu; artık o günkü gerçek stoğu gösteriyor.
- Ana sayfadaki "Tahmini kâr" sepet indirimini düşmüyordu; indirimli satışta kâr olduğundan yüksek görünüyordu, düzeltildi.
- Telefonda kullanıcı adı ve şifreyle girilince o telefonun bekleyen bağlantı isteği kendiliğinden kalkıyor; bilgisayarda boşuna "Telefon bağlanmak istiyor" bildirimi kalmıyor ve istekler birikmiyor.

### Eklendi

- Tedarikçi hesabına aynı fatura numarasıyla elle ikinci kez borç yazılırken program artık soruyor; onay vermezseniz borç eklenmiyor.
- Yüzdeyle toplu fiyat değişikliği artık sonuç penceresindeki "Geri al" düğmesiyle geri alınabiliyor; sonradan değişen fiyatlara ve geçmiş satışlara dokunulmuyor.

## [1.14.141]

### Düzeltildi

- 1280 piksel genişliğindeki ekranlarda "Diğer" düğmesi sayfayı yana kaydırmıyor.
- "Depo Bazında Kâr" raporu müşteri iadelerini de düşüyor; iade edilen ürünün kârı artık depoda görünmüyor.
- Kâr-Zarar raporunda "Tedarik" türündeki giderler artık net kârdan ikinci kez düşülmüyor; net kâr Muhasebe özetiyle aynı.

## [1.14.140]

- Müşteri ekranında bağlantı kopunca eski sepet yaklaşık 15 saniye sonra silinir, "Bağlantı bekleniyor" yazar; bağlantı gelince kendiliğinden döner.
- Sunucu bilgisayarının tarihi geride kalmışsa (örneğin BIOS pili bitince) Satış ve Kasa Kapanışı ekranları uyarır; satış engellenmez.
- Etiketler sayfasında fiyat listesinden toplu fiyat değiştirmeden önce özet gösterilip onay istenir; hemen ardından "Geri al" ile eski fiyatlara dönülebilir.

### Düzeltildi

- Fotoğraftan okunan iskontolu faturalarda KDV hariç toplam artık iskonto düşülmüş olarak okunuyor; faturadaki tutarlar bunu doğrulamıyorsa eskisi gibi bırakılıyor.
- Depo ödemesinde kaldırdığınız "Kasadan ödendi" işareti, tarih, ödeme şekli ya da işlem türü değişince kendiliğinden geri gelmiyor.
- Muhasebe özetinde "Alış faturaları (n)" adedi artık belge sayar; geri alınıp yeniden stoğa alınan fatura bir kez sayılır. Tutarlar değişmez.
- Muhasebe ekranının "Diğer" menüsüne yönetici için "Geçen ayın tek sayfalık özeti (PDF)" bağlantısı eklendi.
- Masaüstü ana sayfadaki "Bugünkü Ciro" kartında o gün iade varsa "İade … · Net …" satırı görünür; net tutar kasadaki "Toplam Ciro" ile aynıdır.
- Elle girilen veya fotoğrafla okunan faturanın önizlemesi "Fatura önizleme" başlığını taşır; e-fatura önizlemesi eski başlığıyla kalır.
- Elle girilen fatura daha önce girilmiş diye reddedilirse hangi faturayla çakıştığı bağlantısıyla yazıyor; boş kalan taslak "Taslağı sil" düğmesiyle silinebiliyor.
- Faturalardaki "Ödenmemiş" süzgeci artık ödeme şekli "Belirsiz" olanlar dahil borcu açık bütün faturaları gösteriyor. Ters işlemle kapatılan fatura ödeme takviminde borç görünmüyor.
- Aynı fatura iki pencerede ya da telefonda açıkken yazdıklarınız artık silinmiyor: neyin değiştiği gösterilir, satırlar iki yerde de değiştiyse hangisinin kalacağını siz seçersiniz.
- Form açıkken oturum kapanırsa şifrenizi aynı ekranda girip kaldığınız yerden devam edersiniz. Başka kullanıcı girerse yazılanlar silinir; hiçbir kayıt kendiliğinden gönderilmez.
- Telefonda "Stoğa al" reddedilirse neden artık fatura penceresinde yazıyor. Toplamlar tutmuyorsa "Toplamı düzelt" düğmesi düzeltme formunu açıyor.

### Eklendi

- Peşin fatura stoğa ya da cariye işlenirken nasıl ödendiği soruluyor: kasadan nakit, banka/kart ya da sonra belirteceğim. Kasadan nakit seçilirse tutar bugünün kasasından düşer; stok girişi geri alınınca kasa da düzelir.
- "Sonra belirteceğim" denen ödemenin kaynağı, Tedarikçiler sayfasındaki cari hesapta "Nasıl ödendi?" düğmesinden tamamlanıyor.

## [1.14.139]

### Düzeltildi

- Program portu başka bir programdaysa artık açılmış gibi görünmüyor; nedenini kayda yazıp kapanıyor ve yeniden deniyor.
- İzlenen fatura klasörüne konan PDF ve fotoğraflar sessizce beklemiyor; Sistem sayfasında kaç tane olduğu ve nasıl yükleneceği yazıyor.
- Çok faturalı eczanede fatura listesi, stoğa alınmama nedenlerini beklemeden açılıyor; nedenler hemen ardından satırlara yazılıyor.
- Genel toplamı eksi olan alış faturası onaydan önce kritik uyarı veriyor.
- Zam Günü sayfasında fiyatı düşen ilaçlar: düşüş gününün başındaki stok, kayıtlı karekodlar ve Excel. Bildirim gönderilmez.
- SGK döneminde, satılan ilaçla eşleşen hasta raporu alım tarihinde geçerli değilse uyarı çıkar.
- Aylık yönetici raporuna tek sayfalık özet PDF.
- Hastaya giden hazır mesajlarda ilaç adı yazmaz.

## [1.14.138]

### Düzeltildi

- Asistan ödeme ve vade yanıtlarında aynı notu iki kez yazmıyor.

### Alış Faturaları

- Ekstre karşılaştırmasında aynı vergi numaralı deponun farklı unvanla yazılmış faturaları ve ödemeleri birlikte aranır; kayıtlı fatura "eksik" gösterilmez.
- Arşiv araması da "sifa" yazınca "ŞİFA" kaydını bulur.
- Excel'de iptal edilen faturanın durumu "İptal edildi" yazar.
- Fatura bağlantısı, satıra çift tık ve Enter faturayı doğrudan açar.
- Yeni elle faturada "Kaydet ve onayla" önce faturayı kaydeder; onayı engelleyen maddeler aynı ekranda görünür. Vazgeçilen boş fatura listede kalmaz.
- Daha önce yüklenmiş belge yeniden seçilirse "Bu belge zaten var" satırı ekranda kalır ve mevcut faturayı açar.
- Benzer fatura uyarısında belge ayrı fatura olarak eklenebilir.
- "Tüm ürünleri stoğa ekle" ile giren faturada katalogdaki alış fiyatı kendiliğinden değişmez; artık bu açıkça yazılır ve eski → yeni fiyat gösterilir.
- "Yeni alış fiyatlarını yaz" düğmesi fiyatları kataloğa yazar. Yarıdan fazla düşen fiyat önce sorulur; stok girişi geri alınırsa eski fiyat da döner.
- Fatura ve tedarikçi aramasında büyük/küçük ve Türkçe harf farkı gözetilmez: "sifa", "şifa" ve "ŞİFA" aynı kaydı bulur. Tedarikçiler Türk alfabesine göre sıralanır.
- Onaylanan irsaliye, ay sonu alış toplamına faturasıyla birlikte ikinci kez eklenmez; muhasebe paketinde fatura gibi görünmez.
- İptal edilen fatura "Onay bekleyen" sayısında kalmaz ve ay sonu raporunu bekletmez.
- Ay sonunda toplama girmeyen belgelerin nedeni kod yerine açık yazılır; hizmet ve gider faturası pakette kendi adıyla görünür.
- Satırı ürüne bağlamak ya da özgün belge eklemek, henüz kaydedilmemiş düzeltmeleri silmez. Kaydetmeden listeye dönerken ya da sayfayı kapatırken uyarı çıkar.
- "Toplamları satırlardan doldur" belge iskontosunu düşer; barkod düzeltilince satırın adı da yeni ürüne geçer.
- Adı yazılmamış ama tutarı olan satır artık kaydederken sessizce atılmaz.
- Tedarikçiler sekmesi, faturada unvanı başka yazılan ama vergi numarası aynı olan faturaları da sayar. Vadesi 30 günden uzun borçlar "Bütün açık borçlar" ile görülür.
- Ürün Kalemleri sekmesinde en düşük ve en yüksek maliyet yeniden görünür. Çok sayıda fatura birlikte onaylanırken istek sınırına takılanlar beklenip yeniden denenir.
- CSV dosyasında tutarlar Türkçe Excel'in doğru okuduğu virgüllü biçimde yazılır; para birimi ve belge tipi sütunları eklendi.
- Para birimine "TL" ya da "₺" yazılan fatura dövizli sayılmaz.
- Yarım inmiş e-Fatura dosyası eksik satırlarla kaydedilmez, yeniden indirmeniz istenir.
- Stoğa girmeyen fatura nedenini listede ve ayrıntıda yazar: "Stoğa alınmadı: tedarikçiyi seçin".
- Tedarikçi o satırdan, fatura ayrıntısından ya da toplu onay sonucundan seçilir; stok ve borç birlikte yazılır. Telefonda da ayrıntıdan seçilir.
- Stok girişi geri alınıp düzeltilen fatura, onaylanırken yeniden stoğa alınabilir.
- Elle girilen satırda birim boşsa kutu sayılır. Stoğa giremeyen satırda miktar, birim ya da SKT sorunu ayrı ayrı söylenir.
- Mal girişinde SKT boş bırakılırsa ürün kartındaki tarih artık sessizce yazılmaz; program karttaki tarihi gösterip kullanılsın mı diye sorar.
- Vazgeçilirse hiçbir şey kaydedilmez, kutunun üzerindeki tarih girilebilir.
- Telefonda stoğa alırken depo bir kez sorulur; ardından SKT ya da fiyat sorusu gelince aynı depo sorusu tekrar çıkmaz.

### Kasa

- Kasanın kapalı olup olmadığı sorulamazsa bir kez daha denenir; yine olmazsa bunun denetlenemediği yazılır.
- Yetkisi olmayan sayfadan dönen kullanıcı, açabildiği sayfada "yetkiniz yok" uyarısını artık görmez.

### Görünüm

- Ana sayfanın ilk ekranında bugünkü satış, kritik stok, yaklaşan miat, onay bekleyen faturalar ve vadesi gelen ödemeler birlikte görünür.
- Banko tahtası ayrı sayfaya taşındı: Ana Sayfa'da "Diğer" menüsünden açılır.
- Sistem Durumu'nda uzun bölümler ayrıldı: yapay zekâ bağlantısı ve izinleri "Yapay zekâ", hız testi, ayar aktarımı, örnek veriler ve tablo sayıları "Bakım" bölümündedir.
- Destek ekranında yalnız son sürümün notları açık gelir; öncekiler tek tıkla açılır.
- Stok listesinde Toplu Fiyat, CSV ve Stok Hareketleri "Diğer işlemler" menüsünde toplandı; telefonda özetler ve süzgeçler tek satırda yana kayar, ürünler daha yukarıda başlar.
- Çek / Senet ekranında belgeler önce görünür; kayıt formu "Yeni Çek / Senet" düğmesiyle açılır.
- Telefonda sayfa başlığı ve düğmeleri daha az yer kaplar.
- Bilgisayarda menü sola alındı: en çok kullanılan sayfalar üstte, kalanlar beş grupta. Menü simgelere daraltılabilir ve seçim hatırlanır; küçük ekranda eskisi gibi çekmecededir.
- Üst çubukta yalnız arama, bağlantı, bildirim ve hesap kaldı; tema seçimi hesap menüsündedir. "Hızlı satış" ve yapay zekâ asistanı sol menünün altındadır, hiçbir şeyin üstünü örtmez.
- Ana Sayfa uyarıları birer satırda, günün rakamlarını tek sırada gösterir; ardından ilgilenilecek işler ve son işlemler gelir.
- Kasa Kapanışı, Veresiye Defteri ve Mal Kabul menünün üstünde, tek tıkla açılır. Kendi sık kullandığınız sayfaları "Üste sabitle" ile seçebilir, bunları kaldırabilirsiniz.
- Telefon bağlama isteği artık kasadaki işin önüne pencere açmaz: köşede kısa bir bildirim çıkar, istek zil menüsünde kalır ve oradan onaylanır.
- Yan menü kalktı: bütün sayfalar üstte yedi kategoride (Ana Sayfa, Satış, Stok, Alış, Hastalar, Para, Yönetim); altındaki sırada seçilen kategorinin sayfaları durur, sığmayanlar "Diğer" listesindedir.
- Telefon genişliğinde menü tam ekran açılır; sayfa adı yazılarak aranır.

### Fatura

- Alış Faturaları baştan düzenlendi: liste bütün genişliği kullanır; her satırda depo ve numara, tarih ve vade, toplam ve durum yazar. Renk yalnız dikkat isteyen faturalarda görünür.
- Satıra basınca ayrıntı sağda açılır; Esc, "Kapat" ya da geri düğmesiyle kapanır. KDV, kaynak ve sayfa bilgisi bu paneldedir.
- Beş ana sekme vardır; durum çipleri ve öteki görünümler tek sıradadır. "Fatura ekle" ve "Diğer" sayfa başlığındadır; Excel ve ay sonu raporu "Diğer" menüsündedir.
- Toplu onay kutuları yalnız "Seç" düğmesine basınca görünür.
- Onay bekleyen faturalar seçili dönemde olmasa da listenin başında görünür; menüdeki sayı ile "Onay bekleyen" sayısı aynıdır. Etkin arama ve süzgeç listenin üstünde yazar, "Temizle" ile kalkar.
- Fatura ayrıntısı tek ekrana sığar: depo, numara, tarih, toplam, satırlar ve "Kaydet ve onayla" kaydırmadan görünür; belge ve kontrol listesi yandadır.
- Uyarılar tek listede düz cümleyle yazar; cümleye basınca ilgili satıra ya da alana gidilir. Eşleşmeyen satırdaki "Ürün seç" düğmesi katalogdan ürün bağlar ya da yeni ürün açar.
- Tutarlar her yerde 1.400,00 biçiminde yazar. Az kullanılan bilgiler "Diğer fatura bilgileri" bölümündedir.
- Fatura ayrıntısında uzun ürün adı kesilmez, gerekirse iki satıra yazılır.
- Fatura listesinde stoğa girmeme ve okunamama nedeni kısa yazar; tam cümle faturayı seçince sağdaki panelde ve ayrıntıda görünür.
- Telefonda fatura ayrıntısında altta yalnız "Kaydet" ve "Kaydet ve onayla" sabit kalır, toplamlar içerikle kayar; "Şüphelileri üste al" gibi satır araçları tek menüdedir.

### Satış

- Satış ekranında aynı işlem iki kez durmaz: alttaki kısayol çubuğunda yalnız Yardım, Barkod ve Eşdeğer kaldı; İptal, Askıya Al, Veresiye, Kart ve Satışı Tamamla tahsilat panelindedir. Bütün tuşlar (F3, F5, F8, F11, F12, Ctrl+Enter) eskisi gibi çalışır.
- "Reçeteli / SGK işlemi" kutusu düzgün görünür; satış ekranındayken "Yeni Satış" düğmesi gösterilmez.
- Sayfa açılırken, satış kaydedilirken ya da fiş penceresi açıkken okutulan ürün kaybolmaz; yeni sepete girer.

### Sistem

- Sistem Durumu uzun tek sayfa yerine bölüm bölüm açılır: solda bölüm listesi, sağda seçilen bölüm. Arama bütün bölümlerde arar.
- "Nasıl kullanılır?" kartları yerine açık bölümün altında tek bağlantı vardır.

### Telefon

- Bilgisayara QR koduyla bağlanan telefonda "Barkod tara" ve paylaşma düğmeleri artık çalışır; daha önce Android'de çıkmıyor, iPhone'da basınca yanıt vermiyordu. Kamera izni kapalıysa ya da telefon yanıt vermezse ne yapılacağı tek cümleyle yazar. Uygulamanın yeni sürümü gerekir; eski sürümde gün sonu özeti WhatsApp ile gönderilir, öteki metinler kopyalanır, barkod elle yazılır.
- QR koduyla bağlanan iPhone'da telefon bildirimleri açılıp kapatılabilir, dokunulan bildirim ilgili kaydı açar.
- Raf sayımında sürekli kamera açılamayan bağlantıda kutular tek tek okutulabilir.
- Güvenlik: telefonun kamera, paylaşma, bildirim ve benzeri yetkilerine yalnız uygulamanın kendi sayfası ile QR koduyla eşleşmiş bilgisayarın sayfası ulaşır; başka hiçbir sayfa ya da sayfa içi çerçeve ulaşamaz.
- Telefonda Depo cari ekranı "Yükleniyor…" yazısında kalmıyor; Fatura Tara ve Depo cari İngilizcede de çevrildi.
- Taslak telefona kaydedilemese de fatura gönderilir ve ikinci kez oluşmaz.
- iPhone'da iade ekranındaki tarih kutusu ekrandan taşmıyor.
- Fatura Tara tek düğmeye indi: sayfayı çekin, gönderin. Hiçbir kutu işaretlemeniz gerekmez; galeri, PDF ve diğer seçenekler bir dokunuş ötede durur.
- Gönderdikten sonra fatura gönderiliyor, okunuyor ve hazır adımları yazar; hazır olunca kalemleri tek dokunuşla açılır. Okunamazsa nedeni ve ne yapacağınız yazar. Beklemeden çıkabilirsiniz, sonuç Faturalar sekmesinde de görünür.
- Kasa, Muhasebe, Müşteriler ve Profil sadeleşti; tutarlar telefonda da bilgisayardaki gibi "114,70 TL" yazılır.
- Eczacı ve yöneticinin telefonunda alt menüde "Faturalar" sekmesi var: faturalar listelenir, aranır ve duruma göre süzülür. Yeni fatura aynı ekrandaki "Fatura ekle" düğmesiyle çekilir.
- Bildirimler artık her ekranın üstündeki zilden açılır; okunmamış sayısı zilin üstünde yazar.
- Mal kabulde alış fiyatı bilinmeyen ürün artık 0 TL ile stoğa girmez: fiyatı sorulur, ücretsiz gelen kutuda "Bedelsiz" seçilir.
- "Web kasa kapanışını aç" kasa kapanışını uygulamanın içinde, oturumunuzla açar; açılamazsa ne yapacağınızı yazar.
- Telefonun yazı boyutu en büyükteyken ekranlar yana taşmaz, alt menü okunur; uzun fatura numarası tutarı bölmez.
- Fatura stoğa alınırken fiyatı okunamayan satır 0 maliyetle girmez; hangi üründe ne yapılacağı yazılır.
- Telefon ekranları sadeleşti: her ekranda tek ana düğme var ve altta, başparmağın yanında durur. Ana ekranda önce satış özeti ve en sık kullanılan işlemler görünür; diğerleri "Tümü" ile açılır.
- Hızlı satışta toplam ve "Satışı tamamla" hep görünür. Müşteri, indirim ve sepeti boşaltma "Diğer seçenekler" altındadır.
- Reçeteli ve reçetesiz satış toplamları, aylık hedef ve popüler ürünler satış ayrıntıları ekranına taşındı.
- Telefonun görünümü baştan düzenlendi: tek düz zemin, ince çizgili listeler; renk yalnız dikkat isteyen yerde. Alt menüde her simgenin altında adı yazar ve menü hiçbir düğmeyi örtmez.
- Bir ekrandan geri dönünce liste kaldığı yerde açılır. Alttan açılan pencereler aşağı çekilince ya da telefonun Geri hareketiyle kapanır.
- Hareketler kısaldı, sürekli oynayan süsler kalktı. Telefonda "hareketi azalt" açıksa ekranlar kaymaz.

## [1.14.137]

- Eczam'ı durdururken ya da güncellerken aynı portu kullanan başka bir program artık kapatılmıyor; yalnız bu bilgisayardaki Eczam sunucusu kapatılıyor.

### Asistan

- Asistan artık iadeleri, iptal edilen satışları, kartla satışı, kasada olması gereken parayı, kasanın kapanıp kapanmadığını, stok değerini, en az satan ürünü, toplam veresiye alacağını ve en çok hangi depoya borçlu olduğunuzu söylüyor. “Peki onlardan en acili hangisi” gibi takip sorularını da anlıyor.
- “Hangi faturaların vadesi geldi” sorusu artık “Yaklaşan ödemeler” kartıyla aynı faturaları ve toplamı veriyor; henüz onaylanmamış faturaları da gösterip kaçının onay beklediğini yazıyor. Hesaba girmeyen kayıt varsa sayısı ve nedeni söyleniyor.
- Bilgisayarda hesaplanan satış yanıtı şubenin bütün satışlarını sayıyor ve kârdan iadeleri düşüyor; rakamlar raporlarla aynı. Yapay zekâ hizmetine giden özet eskisi gibi kısmi kalıyor ve yanıtın ilk satırı bunu söylüyor.

### Hasta güvenliği

- Etken maddesi tuzuyla, dozuyla ya da İngilizce adıyla kayıtlı ürünlerde ("diklofenak sodyum", "ibuprofen 400 mg", "escitalopram") etkileşim, aynı etken madde, alerji, gebelik ve yaş uyarıları artık atlanmıyor.

### Fatura

- Adedi okunamayan fatura satırı artık kaybolmaz: satır tutarı ve net fiyat tek bir adedi kesin gösteriyorsa adet hesaplanır ve uyarı yazılır, göstermiyorsa adet boş bırakılır.
- Ayracı silik vade ve fatura tarihi uyarıyla okunur; eksik okunan fatura numarası tahminle tamamlanmaz, okunan kısmı uyarıda gösterilir.
- Satıcı adı, vergi numarası kayıtlıysa tedarikçi kartından alınır. Raf kodu ürün adına karışmaz, “2OMG” gibi dozlar “20MG” olarak düzeltilir.
- Telefonda "daha önce yüklenmiş" denilen fatura sayfaları yeni fotoğraf eklenince listeden çıkıyor; sonraki gönderime karışmıyor ve mevcut faturayı açma düğmesi görünüyor.
- Aynı fotoğraf bir gönderimde iki kez varsa tek sayfa sayılıyor; sayfalarından biri başka faturada kayıtlıysa mükerrer olabileceği uyarılıyor.
- Nöbetçi takvimindeki ay düğmeleri ve telefondaki "son 7 gün" iade listesi Türkiye saatine göre doğru günü gösteriyor.

### Kayıt ve kasa

- Aynı müşteri ya da ürün kartı iki pencerede açıkken, ikinci kayıt birincinin değişikliğini artık sessizce silmiyor. Program neyin değiştiğini gösteriyor; yazdıklarınız formda kalıyor.
- Depoya nakit ödeme girerken “Kasadan ödendi” kutusu işaretli geliyor ve tutar kasadaki nakitten düşülüyor. Ödeme geri alınınca kasa da düzeliyor. Aynı ödemeyi Kasa Kapanışı sayfasında elle çıkış olarak girdiyseniz kutunun işaretini kaldırın.
- Alış fiyatı boş ücretli mal kabul satırı, okunamayan tutar ve 0-100 dışındaki indirim artık kaydedilmiyor.

## [1.14.136]

### Asistan

- Yapay zekâ asistanı artık günlük yazıyla sorulan soruları anlıyor: “parol var mı”, “augmentin kaça”, “dün ne kadar sattık”, “ödenmemiş faturalar”. Yazım yanlışı ve eksik Türkçe harf sorun olmuyor; emin olamazsa tıklanabilir seçenek sunuyor. Bu sorular bilgisayarınızdan çıkmıyor.
- Yönetici isterse Ayarlar, Güvenlik bölümünden şubesi için “Serbest sohbet”i açabilir. Kapalı gelir. Açıkken yalnız programın yanıtlayamadığı sorular, kişisel bilgiler gizlenerek yapay zekâ hizmetine gönderilir; asistan kayıt değiştiremez. Programda kayıtlı olmayan adlar tanınmayabileceği için soruya hasta bilgisi yazılmamalıdır.
- Asistan, kör sayım açıkken kasiyere stok adedini göstermiyor ve satış rakamlarında müşteriye bağlı, reçeteli ve veresiye satışların hariç olduğunu yazıyor.

### Fatura

- Telefonla çekilen faturada satırlar artık düşmüyor: rakam yerine harf okunan hücreler (10 yerine “TO”, 0 yerine “o”, %20 yerine “420” gibi) adet × fiyat − iskonto = tutar hesabı ve faturanın KDV toplamıyla doğrulanıp düzeltilir.
- Hesabın doğrulamadığı satır listede kalır, okunamayan alan boş bırakılır ve hangi satırda ne eksik olduğu uyarıda yazar.
- Sıra numarası ürün adının önünde kalmaz; adı sayıyla başlayan ürünler olduğu gibi korunur. Ürün adındaki sayılar (5 AMPUL, B12, 500 MG) adet sanılmaz.
- Fotoğraftan okunan faturada barkod sütunu artık ürün adına karışmaz; geçerli barkod kalemin barkod alanına yazılır.
- "1 FLAKON", "14 SASE" gibi sayı ve birimle biten ürün adları eksik okunmaz; adı alt satıra taşan ürünlerin adı doğru sırayla birleşir.
- PSF, depocu fiyatı ve birden çok iskonto yüzdesi olan geniş depo faturası okunur, iskonto özeti ürün sanılmaz; tek harfi bozuk tarih etiketi tanınır. Aynı fişin ikinci fotoğrafı, ilkinde vergi numarası ya da tarih okunamamış olsa da “mükerrer olabilir” diye uyarır ve stoğa kendiliğinden girmez.
- Telefon, adres, vergi no, irsaliye ve ödeme satırları ürün sanılmaz. Hesabı tutmayan satırda adet kesinmiş gibi yazılmaz; boş bırakılır ve uyarıda belirtilir.
- Telefondan ya da bilgisayardan gönderilen fatura fotoğrafı, yapay zekâ seçilmese de artık eczane bilgisayarında kendiliğinden okunur; fotoğraf bilgisayardan çıkmaz. Okuma ayrı çalışır: satış ve kasa beklemez, bilgisayarın belleği yetmese de program kapanmaz; fatura sırada bekler ya da nedeni yazar.
- Yapay zekâ okuyamazsa (internet, anahtar, kredi) fatura boş kalmaz: bilgisayardaki okumanın sonucu yazılır, nedeni uyarı olarak görünür.
- Okunamayan faturada neden ve ne yapılacağı telefonda ve bilgisayarda yazar. Telefon, gönderilen faturanın okunmasını bekleyip sonucu gösterir; iPhone uygulamasında çalışamayan "Çevrimdışına hazırla" düğmesi ve kırmızı hatası artık görünmez.
- Yapay zekânın okuduğu fatura, veritabanı o an meşgulse kaybolmaz: kayıt kısa aralıklarla yeniden denenir, ikinci kez ücret ödenmez. Tedarikçi kartı olmadığı için stoğa alınmayan faturada nedeni yazar.

### Düzeltildi

- Kâr–zarar raporu günün bütün satışlarını ve iadelerini toplar. Önceden aynı gün birden çok satış varsa yalnız sonuncusu sayılıyor, ciro ve kâr eksik görünüyordu; kayıtlar etkilenmedi.
- Asistanın kâr ve en çok satan tutarları satış geneli indirimi düşülmüş tutardır.

## [1.14.135]

### Alış Faturaları

- Mal Kabul ekranına yüklenip borcu yazılmadan stoğa giren eski e-Faturalar da "Stoğa alındı, borcu yazılmadı" listesinde görünür. "Borcu yaz" tedarikçiyi sorar ve borcu bir kez yazar; stok değişmez.
- Mal Kabul ekranına doğrudan yüklenen e-Fatura'nın tedarikçisi tanınmıyorsa program tedarikçiyi sorar; siz seçmeden ne stok ne borç yazılır. Önceden mal stoğa giriyor, borcu yazılmıyordu.
- Aynı vergi numarası iki tedarikçi kartında kayıtlıysa program ilk kartı kendiliğinden seçmez; önceden girilen malı faturaya bağlarken de borcun hangi karta yazılacağını sorar.

### Kasa

- Gün kasası kapatıldıktan sonra satış ekranı, işlemin hangi günün kasasına yazılacağını tarihiyle söyler; satış engellenmez.
- Sonraki kasa kapanışı ekranında, önceki kapanıştan sonra yapılan satış, iade ve tahsilatlar kart tutarlarıyla birlikte listelenir.

## [1.14.134]

### Alış Faturaları

- Tutarı sıfır olan bedelsiz satır, ürünün katalogdaki alış fiyatını artık değiştirmez.
- Stok girişinde alış fiyatı değişen her ürün eski ve yeni fiyatıyla listelenir.
- Alış fiyatı yarısından fazla düşüyorsa program yeni fiyatı yazmadan önce sorar; stok her durumda girer.
- Satırda miktar, fiyat ya da iskonto değiştirilince tutar ve KDV hemen yeniden hesaplanır; bilgisayarda ve telefonda aynıdır. Kendi yazdığınız tutar korunur, fark satırda görünür.
- Elle değiştirilen satırda miktar × fiyat − iskonto tutarı vermiyorsa onay listesi bunu söyler ve satır düzeltilmeden ürünler stoğa girmez.
- Telefondaki satır düzenleme formuna iskonto alanı eklendi.
- Fatura onaylanıp stoğa alınırken tedarikçi bulunamazsa program tedarikçiyi sorar: kayıtlı kartı seçin ya da faturadaki ad ve vergi numarasıyla yeni kart açın. Stok ve borç birlikte, bir kez yazılır.
- Kendiliğinden okunan faturada tedarikçi bilinmiyorsa ürünler stoğa alınmaz, fatura "Tedarikçiyi seçin" nedeniyle bekler.
- Daha önce stoğa alınıp borcu yazılmamış faturalar Ödemeler ve Vadeler ile Tedarikçiler ekranında listelenir; "Borcu yaz" düğmesi borcu yazar, stoğa dokunmaz.

### Mal Kabul

- Daha önce girilen mal, tedarikçisi kayıtlı olmayan bir faturaya bağlanırken tedarikçi sorulur; seçmeden ya da yeni kart açmadan işlem yarım kalmaz.
- Telefonda mal kabul yaparken aynı fatura numarası daha önce kullanılmışsa onay sorulur; önceden yalnızca hata çıkıyor, kayıt yapılamıyordu.

## [1.14.133]

### Düzeltildi

- Güncelleme sırasında programın dosyaları başka bir işlem tarafından kullanılıyorsa kurulum artık hiçbir şey silmeden vazgeçer ve eski sürümü yeniden açar; program kapalı kalmaz.

## [1.14.132]

### Kasa

- Son kapanıştan beri kapatılmamış günler Kasa Kapanışı ekranında tarih ve net nakitle listelenir; her biri oradan ayrıca kapatılabilir. Kapatılmazsa nakitleri bugünün beklenen nakdine "Kapatılmayan günlerden devir" satırıyla eklenir ve kapanış geçmişinde, X raporunda ve telefondaki Günün Kasası'nda da görünür.
- Nakdi bir kapanışa devredilen gün sonradan ayrıca kapatılamaz; o günün kasa hareketi silinemez, tahsilatı geri alınamaz. Hiç kapanış yapmamış ya da son kapanışı 31 günden eski olan eczanede geçmiş günler devredilmez; ekran son kapanışın tarihini yazar.
- Kasa kapatılırken beklenen nakit yeniden okunur; ekran açıkken başka kasada satış yapıldıysa yeni tutar gösterilip onay istenir.
- Kasa hareketi eklemek ya da silmek, yazılmış sayılan nakdi ve notu artık silmez.
- Eski programdan taşınan müşteri alacağı artık kasada nakit ve tahsilat sayılmaz, "son tahsilat" tarihini değiştirmez; daha önce taşınmış kayıtlar da düzelir, müşteri bakiyesi aynı kalır. Taşınan tedarikçi alacağı da yapılmış ödeme gibi sayılmaz ve banka hareketine önerilmez.

### Telefon

- Telefon bildirimine dokununca ilgili kayıt açılır (fatura, gün sonu, tek ürün kritik stoktaysa o ürün); kayıt silinmişse ya da yetki yoksa bildirim listesi uyarıyla açılır.
- Oturum kapalıyken dokunulan kayıt girişten sonra açılır, başka kullanıcı girerse açılmaz. Bildirimde yalnız tür ve kayıt numarası gider.
- Android'de telefon uygulamasının güncellenmesi gerekir. iPhone ve Android yolu taklit eklentiyle denendi; gerçek telefonda denenmedi.

## [1.14.131]

### Veresiye

- Ödeme planı yalnız gerçek ödemeyi sayar: plandan sonra yapılan veresiye satışın iptali ya da iadesi taksiti ödenmiş göstermez. Plandan önce alınan malın iadesi planın kalanını düşürmeyi sürdürür.
- Karşılıksız çıkan çek ya da senet yeniden portföye alınınca yeni ödeme sayılmaz; plan önceki durumuna döner, bekleme günü ve gecikme uyarıları sıfırlanmaz.
- Muhasebedeki "Veresiye alacağı" artık Veresiye ekranı gibi müşteri müşteri toplanır; bir müşterinin alacağı ötekinin borcunu azaltmaz.
- Nakit ve kartla ödenen satış parça parça iade edilince muhasebe kasa raporu kasa kapanışıyla kuruşu kuruşuna aynı çıkar.

### Veri taşıma

- Eski programdaki satışlar artık **geçmiş satış** olarak alınabiliyor: Veri Taşıma'da tablonun türünü "Geçmiş satışlar" seçin, sütunları eşleştirin, denemeyi görün, onaylayın. Bu satışlar yalnız görüntülenir; stok, kasa, veresiye, ciro, KDV, SGK ve kâr raporlarına girmez.
- İlaç kartında ürünün Eczam öncesi aylık satış adedi, müşterinin satış geçmişinde eski programdan aldıkları ayrı başlık altında görünür. Ürün yalnız barkodla, müşteri yalnız telefonu ve adı birlikte tutunca bağlanır; eşleşmeyen ürünler listelenir. TC kimlik no, tanı ve reçete sütunları alınmaz.
- Aynı dosya ikinci kez alınınca satışlar çoğalmaz. Süren aktarım iptal edilebilir, bitmiş aktarım da ne kalkacağı gösterildikten sonra tek seferde geri alınabilir.

### Düzeltildi

- Bilgisayar ekranlarında tutar ve adet "1.000" yazınca bin okunur; daha önce 1 okunuyordu. "1.250,50", "12,5" ve "12.5" de doğru okunur; tarayıcının dili sonucu değiştirmez.
- Noktalı ya da virgüllü yazımda nasıl okunduğu kutunun altında görünür. Okunamayan yazım kaydedilmez, ileti alanda çıkar.
- Döviz kuru, puan değeri ve doz gibi alanlarda iki türlü okunabilen yazım ("41.250") kabul edilmez; ondalık için virgül kullanın.
- Telefonda tutar ve adet "1.000" yazınca bin okunur; daha önce 1 okunup 1 TL tahsil edilebiliyordu. "1.250,50" de kabul edilir; emin olunamayan yazım reddedilir.
- Aynı okuma fatura bilgileri, fatura kalemi, ürün satış fiyatı ve raf sayımı adet kutularında da geçerlidir.
- Transferler ekranı işlemden sonra yenilenirken başka sayfaya geçilirse ekran bozulmuyor; dönünce ürün eklenip transfer gönderilebiliyor.

### Stok

- Karekodunu okutarak sattığınız ya da komşu eczaneye verdiğiniz kutu artık kendi partisinden düşer ve geri gelince aynı partiye döner. Partisi kayıtta yoksa eskisi gibi miadı en yakın partiden düşer.
- Komşu eczaneye miadı geçmiş kutu verilecekse transferdeki gibi onay istenir; karekod okutmadan verirken önce miadı geçmemiş kutular çıkar.
- Sayım eksiği ve parti seçmeden yapılan stok çıkışı önce geri çağrılmamış partilerden düşer. Kutuların tamamını karekodla saydıysanız eksik çıkan parti düşer.
- Mal kabulü geri alırken ve parti bilgisi olmayan stok aktarımında da geri çağrılan parti en sona kalır.

### Satış

- Telefonda yanıtı geciken satış yeniden gönderilince ikinci kez yazılmaz; sepet arada değiştiyse önceki satış gösterilir, karar size bırakılır.
- Sunucunun kabul etmediği çevrimdışı satış ana ekranda uyarı olarak kalır; ürünleri, adedi, tutarı, saati ve nedeniyle açılır.
- Kampanyalı ürün bağlantı yokken kampanyalı fiyatıyla satılır. İndirimi son kullanma tarihine bağlı üründe para alınmadan önce bağlantı istenir.
- Kasa kapatıldıktan sonra yapılan ya da gönderilen çevrimdışı satış bildirilir; telefondaki indirim kutusu Türkçe yazımı okur.

### Kasa

- Telefonda tahsilat yazılmadan önce okunan tutar ve kalacak borç gösterilir, onay istenir.
- Yetkili kullanıcı tahsilatı telefondan geri alabilir; bilgisayardaki kurallar (dönem kilidi, kapanmış kasa) aynen geçerlidir.
- Kısmi teslim alınan sipariş telefonda açık listede görünür; mal kabul kalan adetle gelir.
- Telefonda iade için fiş numarasıyla satış açılır, bir günün satışları seçilir ve 20'den fazlası listelenir.

### Yedekleme

- Reçete ve rapor belgeleri 150 MB’ı geçince yedek hiç alınmıyordu; bir belge dosyası silinmişse de aynısı oluyordu. Artık belgeler ve faturaların asılları boyut sınırı olmadan yedeğe girer, veritabanı yedeği belge yüzünden hiçbir zaman düşmez.
- Diskte yer yetmediği ya da dosya okunamadığı için yedeğe girmeyen belge olursa ana sayfa, Yedekleme ve Sistem ekranı kaç dosyanın eksik olduğunu yazar. Eksik yedeğin adında “eksik” ya da “kayip” geçer; yer açılana kadar belgeleri içeren son yedek silinmez.
- Çok belgeli yedek geri yüklenirken belgeler yerine konurken kasalar yanıt vermeyi sürdürür. Böyle bir yedeği eski Eczam sürümü açmaz, önce programı güncellemenizi ister.

## [1.14.130]

### Banka mutabakatı

- Ekstrede çıkan paranın programda kaydı yoksa “Kayıt oluştur” ile gider ya da tedarikçi ödemesi ekleyebilirsiniz; hareket aynı anda eşleşir. Tarih ve tutar ekstreden gelir, kategori ve tedarikçi yalnız önerilir.
- Aynı tutarda, yakın tarihli bir kayıt varsa program önce onu gösterir; onunla eşleştirebilir ya da ayrı ödeme olduğunu onaylayabilirsiniz. EFT olarak girilmiş tedarikçi ödemeleri de artık eşleştirme listesinde çıkar.
- Eşleşmeyi geri alırken oluşturulan kayıt programda kalır; isterseniz gideri de silebilir, yönetici tedarikçi ödemesini de geri alabilir. Bankadan yapılan ödeme kasadaki nakdi ve kasa kapanışını değiştirmez.

### Çek / Senet

- Çek ya da senet kaydederken müşteri veya tedarikçi seçebilirsiniz: alınan belge müşterinin borcunu, verilen belge tedarikçiye borcunuzu düşürür. Ekstrede "Çek/senet" yazar; kasadaki nakde ve karta eklenmez, tahsil ya da ödeme olunca ikinci kez yazılmaz.
- Belge karşılıksız çıkarsa ya da iade edilirse borç bugünün tarihiyle bir kez yeniden açılır, ilk kayıt da görünür kalır. Kapatılmış kasanın ve muhasebeye kilitlenen dönemin tutarları değişmez.
- Alınan belge tedarikçiye ciro edilebilir: borcunuz düşer, belge karşılıksız çıkarsa iki borç birden açılır. Ciro etmeden önce bu risk hatırlatılır.
- Eski kayıtlar kendiliğinden işlenmez; tek tek "Hesaba işle" diyebilirsiniz. Aynı ödeme yakın tarihte elle girilmişse program önce sorar.

### Stok

- Yanlış girilen **depoya iade** ve **imha** kaydı artık "Geri al" ile geri alınabiliyor. Kutular çıktıkları partiye (aynı parti no ve son kullanma tarihi) bir kez döner; kayıt silinmez, listede tarih, kişi ve nedeniyle "Geri alındı" görünür.
- Depoya iade geri alınınca depo hesabına bugünün tarihiyle ters kayıt yazılır; eski kayıt ve muhasebeye kilitlenen dönemin tutarları değişmez. İade faturası kayıtlıysa önce ne yapmanız gerektiği söylenir.
- Program İTS'ye bir şey göndermez: kutular İTS'ye bildirildiyse bildirimi ayrıca iptal etmeniz gerektiği hatırlatılır.
- Şubeler arası transferde artık **eksik teslim** alınabiliyor: alıcı şube gelen adedi yazar, yalnız gelen kutular stoğa girer. Gelmeyen kutu hiçbir şubenin satılabilir stoğunda görünmez; transferde "eksik" olarak bekler ve Şube Transferleri sayfasındaki listede iki şubeye de görünür.
- Eksik kutu bir kez çözülür: "Alıcıda bulundu" alıcının, "Gönderende kaldı" gönderenin çıktığı partinin stoğuna döner; "Kayıp" neden yazılarak düşülür ve gönderen şubenin aylık yönetici raporunda maliyetiyle gösterilir.
- Transfer gönderirken kutuların karekodları isteğe bağlı okutulabilir. O zaman alıcı da okutarak teslim alır, eksik kutu seri numarasıyla bilinir ve çözülene kadar satılamaz. Program İTS'ye bir şey göndermez.
- Geri çağrılan partiden okutulan kutu başka şubeye gönderilmez. Teslimde geri çağırma onayı yalnız gerçekten gelen kutular için sorulur; "Alıcıda bulundu" da kutuyu stoğa eklediği için aynı onayı ister.

### Emanet Defteri

- Karekod okutmadan verilen ya da alınan emanetin bir kısmı kapatılabilir: "3 kutunun 1'i geldi" deyip adedi yazın; yalnız o kadar kutu stoğa işlenir, kalanı açık kalır. Mahsup da adetle yapılabilir.
- Her kapatma adımı tarih, kullanıcı ve adetle defterde görünür. Verdiğiniz kutular, biliniyorsa çıktıkları partiye döner.
- Aynı emanette karekodlu ve karekodsuz kutular birlikte tutulabilir; bunun için "Okutulmayan kutular karekodsuz" kutusunu işaretleyin.

### Kalite

- Geri çağırma kaydettiğiniz parti artık kasada, hızlı satışta ve telefonda satılamaz, komşu eczaneye emanet verilemez. Karekod okutulmadan yapılan satışta stok başka partiden düşer. Çevrimdışıyken satılmış ya da Medula'da verilmiş kutunun kaydı kaybolmaz; uyarı ve görev açılır.
- Geri çağrılan parti mal kabulde, sipariş tesliminde, stok girişinde, transferde, emanet iadesinde ve toplu stok aktarımında onayınız olmadan stoğa alınmaz. Stok sayımında yalnız uyarı çıkar.
- Geri çağırma kaydı partinin şube stoğunu ve partiden alan müşterileri gösterir; kaydı kapatınca ya da iptal edince parti yeniden satılır. Eski kayıtlarınız da açık sayılır: stokta kutusu olanlar güncellemeden sonra bir kez bildirilir, işi biteni Kalite ekranından kapatın.

### Kasa

- Gün kasası kapatıldıktan sonra yapılan satış, iade ve tahsilat ekranda tek satırla uyarılır; satış engellenmez. Telefondaki satış, iade ve tahsilat ekranları da aynı satırı gösterir. Kapanış ekranı bu işlemleri adet, nakit, kart ve listeyle ayrıca gösterir.
- Kapanıştan sonra kasaya giren nakit, sıradaki kapanışta ayrı satır olarak beklenen nakde eklenir. Eski kapanış kayıtları değişmez.
- İşlem kaydı artık kimlik numarası, kişi ve doktor adı, telefon, adres, e-posta ve açıklama metinlerini tutmaz; yerlerine *** yazılır.
- Müşteri anonimleştirilince eski işlem kayıtlarındaki adı ve kimlik numarasını taşıyan ayrıntılar da silinir.
- Emanet ekranının İngilizce görünümündeki eksik başlık ve açıklamalar tamamlandı.

### Hız

- Kategori, raf, sigorta kurumu ve döviz kuru listeleri her sayfa geçişinde yeniden istenmez; ağ ve bilgisayar daha az yorulur. Bu ekrandan bir kayıt yazılınca liste hemen, başka bilgisayardaki değişiklik en geç bir dakikada tazelenir.

### Yedekleme

- Çok büyük eczanelerde de yedek alınır. Yedek artık parça parça yazılır; önceden yaklaşık 512 MB’ı aşan yedek hiç oluşmuyordu. Dosya biçimleri aynıdır, eski yedekler açılır.
- Yarıda kalan yedek (disk dolması, elektrik kesintisi) hiçbir zaman sağlam yedek gibi görünmez, önceki yedekler durur.
- Yedek alınamıyorsa ana sayfa ve Sistem ekranı hangi tarihten beri sağlam yedek olmadığını yazar. Bulut kopyası alınamadığında Sistem ekranı bunu da gösterir.
- Yedek geri yüklenirken e-posta ve klasör faturaları, Medula, İTS ve diğer arka plan işleri bekler; bu sırada gelen kayıtlar kaybolmaz.
- “Yedeği sına”, güncellemeden önce alınmış sağlam yedeği artık “Eksik tablolar” diye hatalı göstermez.
- Bulut klasöründeki geçici dosya silinemezse (ör. eşitleme programı kilitlediyse) artık yalnız bulut kopyası düşer; bilgisayardaki yedek yine alınır.

## [1.14.129]

- Müşteri kartı anonimleştirilince hasta raporları ve rapor belgeleri artık silinir; geçmiş satış ve reçete kayıtları saklanmaya devam eder.
- Satış, reçete ve alış raporlarının tarih aralığı sorguları büyük veride hızlandırıldı.

### Yedekleme

- 300 MB'tan büyük yedekler artık ekrandan geri yüklenebiliyor: yedeği Eczam'ın kurulu olduğu bilgisayara kopyalayıp **Yedekleme → Eczam bilgisayarından seç** bölümünden seçin. Dosya önce denenir, mevcut verinin güvenlik yedeği alınıp sınanır, sonra geri yükleme başlar.
- Yanlış şifre, bozuk dosya, daha yeni sürümün yedeği ve dolu disk ayrı ayrı açıklanır; bu durumlarda mevcut veri değişmez.
- Yedek şifresinin nereye yazılacağı ve kaybolursa ne olacağı Yedekleme ve Sistem ekranlarında anlatılır.

### Günlük kullanım

- Bağlantı kopup aynı işlem yeniden gönderildiğinde ya da düğmeye iki kez basıldığında satış, iade, tahsilat, stok, emanet, sipariş, mal kabul ve transfer artık ikinci kez yazılmıyor; telefonda da aynı.

### Fatura

- Bilgisayardan "Fotoğraf / PDF yükle" ile seçilen fotoğraf bulanık ya da çok küçükse, gönderilmeden önce hangi dosyanın neden sorunlu olduğu gösterilir; isterseniz yeniden seçer, isterseniz yine de okutursunuz.

### Sigorta ve SGK

- Anonimleştirilen müşterinin raporlu reçeteleri SGK A grubunda kalır; dönem toplamları B grubuna kaymaz.
- Özel sigortada her kurumun geciken tutarı, en eski açık satışı ve vade dağılımı görünür; satış dökümü ve CSV vade tarihiyle ödendi, kısmen ya da açık durumunu gösterir.
- Kayıtlı sigorta kurumunun adı, vergi numarası ve ödeme vadesi artık "Düzenle" ile değiştirilebilir.

### SGK

- **SGK Alacakları > Beklenen ödeme > Reçete grupları**: reçetenin grubunu (C, kan ürünü ya da kendi tanımladığınız grup) tek tek ya da toplu siz seçebilir, isterseniz otomatiğe döndürebilirsiniz. Ana sayfa toplamları, döküm, taslaklar ve karşılaştırma seçiminizi kullanır; Medula fatura listesi başka grup gösteriyorsa öneri çıkar, siz kabul etmeden uygulanmaz.
- Yana kayan tablolara klavyeyle de ulaşılır ve ok tuşlarıyla kaydırılır.
- İngilizce görünümde sayı içeren yazılar ("1 satış" gibi) da İngilizce görünür.

### Veresiye

- Veresiye ve ortak hesap tahsilatında "Havale/EFT" seçilebiliyor: borç düşer, kasadaki nakde eklenmez. Kasa kapanışı, muhasebe, gün sonu özeti ve telefonda havale tutarı ayrı görünür; gelen havale banka hareketiyle eşleştirilebilir.
- Yanlış girilen tahsilatı eczacı ya da yönetici müşterinin hesap penceresinden tek adımda geri alabiliyor. İki satır da hesapta ve ekstrede kalır; taksitler ve banka eşleşmesi düzelir. Ortak hesap tahsilatı bütün üyelerde birlikte geri alınır.
- Kasası kapatılmış ya da muhasebeye kilitlenmiş günün tahsilatı geri alınamaz; program nedenini ve ne yapılacağını söyler.
- Aile ya da kurum hesabı içeren JSON yedeğin geri yüklenememesi düzeltildi.

### Ayarlar

- Veri Taşıma: birden çok şubeniz varsa eski programdan alınan verilerin hangi şubeye aktarılacağını seçebilirsiniz; geçmiş aktarımlar ve geri alma da seçtiğiniz şubeye göre çalışır.
- Büyük Excel/CSV dosyası okunurken kasalar artık beklemez; okumayı "Vazgeç" ile durdurabilirsiniz.

## [1.14.128]

### Günlük kullanım

- Kaydet düğmesine iki kez basmak artık iki kayıt oluşturmuyor; yazılmış bir pencere yanlışlıkla kapanmıyor.
- Kasada "Tahsilat al", "Eksik defterine ekle" ve "Yeni ürün ekle"; stok listesinde "Stok ekle", ana sayfada "Gider ekle" ve "Kasayı kapat", üst şeride sayfa sabitleme ve geçmiş satışın fiş kopyası eklendi.
- Ekran taşmaları, tarih ve yüzde biçimleri düzeltildi; İngilizce görünümde ilk karşılaşılan ekranların yazılarının çoğu çevrildi.

### SGK

- Medula bağlantısı için durum kartı ve **Bağlantıyı sına** düğmesi eklendi. Bağlantı durursa hangi adımda durduğunu ve ne yapacağınızı yazar. Şifre reddedilirse kendiliğinden deneme durur.
- Reçeteleri canlı bağlantıda da kaydetmeden önizleyebilir, alınmamış günleri görüp **Eksik günleri al** ile tamamlayabilirsiniz.
- Medula'dan gönderilen fatura sayfaları program yeniden başlasa da bekler. Çok sayfalı listeler birlikte aktarılır; tanınmayan sütunları siz seçebilirsiniz. Tampermonkey kodunu yeniden kopyalayın (sürüm 1.2).
- **Sorun raporu** düğmesi, hasta bilgisi ve şifre içermeyen bir metin hazırlar; hiçbir yere göndermez.
- Bu bağlantılar gerçek bir Medula hesabında denenmedi. İlk denemede ekrandaki "Medula'yı ilk kez deneyin" listesini izleyin.
- Yeni **SGK Alacakları** ekranı: SGK'nın ne kadar ödeyeceğini adım adım gösterir. Bir tutara basınca dayandığı fatura, kesinti ve reçeteler açılır; geciken ve sıradaki ödemeler takvimde görünür.
- SGK kesintileri tür, neden ve reçeteyle listelenir. İtiraz durumunu ve geri ödenen parayı izleyebilir, listeleri muhasebeciniz için PDF, Excel ya da CSV olarak indirebilirsiniz.
- Medula'daki fatura, kesinti ve ek fatura sayfaları önizlenip onayınızla aktarılır. Bu bölüm gerçek Medula hesabında denenmedi; ilk aktarımı Medula ekranıyla karşılaştırın. Fatura düğmesi için Tampermonkey kodunu yeniden kopyalayın.
- Banka Mutabakatı'nda gelen parayı SGK faturalarına dağıtabilirsiniz. Birden çok seçenek uyuyorsa program kendiliğinden seçmez.

## [1.14.127]

- Banka mutabakatında eşleştiği gider, çek/senet, sigorta tahsilatı ya da depo ödemesi silinen veya geri alınan hareket yeniden "bekliyor" listesine döner.
- Raftaki miadı geçmiş kutular artık miad kampanyasının kasada uygulanmasını engellemez; şubeye transferde de onayınız olmadan gönderilmez.
- Kilitli dönemdeki çek/senet işlemi geri alınamaz; ana sayfadaki SGK grup toplamı iadeleri düşer, iptal edilen satış mükerrer uyarısı vermez.

### Veri taşıma

- Veritabanı yedeğinden ya da programın veritabanından gelen ondalıklı stok ve fiyatlar artık yanlış okunmuyor: 12,000 yazan stok on iki kutu olarak gelir. Buçuklu stoklar yuvarlanmaz, listelenir.
- Müşteri ve tedarikçi hareket dökümlerinde bakiye kişi başına toplanır; toplanamayan dökümler aktarılmaz ve nedeni yazılır. Aynı adı taşıyan, telefonu ve TC'si olmayan kişiler birleştirilmez, elle ayırmanız için gösterilir. "1900-01-01" gibi boş tarihler tarih sayılmaz.
- Yüzlerce tablolu veritabanlarında tablo arama geldi. Ürün, müşteri ve tedarikçi tabloları nedeniyle birlikte önerilir ve kendiliğinden okunur; silinmiş ya da pasif kayıtları dışarıda bırakabilirsiniz. Stok, barkod ya da fiyat başka tablodaysa o tabloyu ekleyip birleştirebilirsiniz.
- Aktarımdan önce deneme sonucu her zaman gösterilir: eklenecek kayıtlar, uyarılar ve dosyadaki toplamla aktarılacak toplamın karşılaştırması.

### Kurulum

- Yeni kurulan program artık boş başlar: tek şube ve varsayılan kullanıcılar gelir; uydurma ürün, müşteri ve depo eklenmez.
- Eski kurulumlarda Sistem Durumu ekranındaki “Örnek verileri kaldır” düğmesi, hiç kullanılmamış örnek kayıtları listeler; onayınızla ve önce yedek alarak siler.
- 300 MB’tan büyük yedek seçildiğinde ekran artık ne yapılacağını açıkça söylüyor.

### Stok ve satış

- Sayım sürerken satılan ya da stoğa giren ürün artık sessizce yanlış stokla kapanmıyor. Program yalnız o ürün için "yeniden sayın" der, kaç kutunun çıktığını yazar. Satılan kutunun karekodu sayımda okutulduysa adet kendiliğinden düşülür.
- Kasada satılmış SGK reçetesi Medula'dan gelince ikinci satış açılmıyor, var olan satışa bağlanıyor. Ürün ya da adet farklıysa reçete yazılmıyor, farkları gösterilip kararı size soruluyor.
- Kampanyalı satışta indirim yalnız kampanyalı ürünün satırından düşülüyor. e-Arşiv faturası, yazarkasa ve muhasebe paketindeki KDV buna göre hesaplanıyor; daha önce kesilmiş faturalar değişmiyor.
- Siparişte "Teslim Alındı (Stoğa Ekle)" artık mal kabul kaydı açıyor. Sonradan gelen faturayı bu girişe bağlayabilirsiniz, mal ikinci kez stoğa girmiyor. Fatura önce stoğa alındıysa program bunu söyleyip siparişi o girişe bağlıyor.

## [1.14.126]

### Satış

- Kasada barkod okutunca sonraki barkodlar öncekine eklenmiyor; art arda ve hızlı okutulan bütün kutular sepete giriyor.
- Bulunamayan barkod ve stoğu biten ürün artık sessizce atlanmıyor, ekranda söyleniyor.

## [1.14.125]

### Veri taşıma

- Sıkıştırılmış SQL Server yedekleri (.bak) artık bilgisayarda SQL Server olmadan da doğrudan okunuyor.
- SQL Server 2012, 2019 ve 2022 ile alınmış bazı yedeklerin "tanınamadı" diye reddedilmesi düzeltildi; eski sürümlerin yedeklerinde kayıt sırası ve eksik kayıt denetimi iyileştirildi.
- Şifreli yedekler yine yalnız sertifikasının bulunduğu SQL Server üzerinden açılabilir.

## [1.14.124]

### Telefon

- Android telefonlara da bildirim gönderilebiliyor; Profil ekranından açılıp kapatılır. Önce bilgisayarda ve uygulamada Firebase kurulumu gerekir (docs/ANDROID-BILDIRIM.md).

### Fatura

- Depoların e-postayla gönderdiği e-Fatura XML, PDF ve fotoğraf ekleri artık posta kutusundan kendiliğinden fatura listesine alınabiliyor. Ayarlar, Bağlantılar bölümünden açılır; başlangıçta kapalıdır.
- Yalnız izin verdiğiniz gönderenlerin e-postaları alınır. Gelen her fatura onayınızı bekler; kendiliğinden stoğa ya da borca işlenmez. Posta kutunuzda hiçbir şey değişmez.
- E-posta şifresi programda saklanmaz; sunucudaki ayar dosyasına yazılır. Kutu art arda okunamazsa bildirim gelir.

### Veri taşıma

- Sıkıştırılmış yedek, bilgisayarda SQL Server varsa onayınızla onun üzerinden açılır: geçici bir veritabanı oluşturulur, tablolar okunur ve sonra kaldırılır; var olan veritabanlarına dokunulmaz.
- ZIP içindeki yedekler de okunuyor; ZIP şifreliyse şifresi bir kez sorulur ve kaydedilmez.
- Şifreli yedek yalnız sertifikasının bulunduğu SQL Server'da açılabilir. Açılamayan yedeklerde nedeni yazılır ve okunabilir yedek almak için hazır komut verilir.

## [1.14.123]

### Fatura

- Fatura listesinde birden çok faturayı işaretleyip sırayla onaylayabilirsiniz; isterseniz onaylananlar stoğa da alınır.
- Elle kontrol isteyen, sonradan değişmiş ya da hata veren fatura onaylanmaz; nedeni sonuç listesinde yazar ve faturayı oradan açabilirsiniz.
- Telefonda faturanın kalemler penceresinde, ürüne bağlı olmayan satırlar "Ürünle eşleştir" düğmesiyle katalogdaki ürüne bağlanabiliyor. Önce öneriler çıkar; ürünü adıyla, barkoduyla ya da kamerayla da bulabilirsiniz. Yanlış eşleşme değiştirilebilir ya da kaldırılabilir.
- Satırlar eşleşince fatura bilgisayara geçmeden telefondan stoğa alınabiliyor. Onaylı faturada eşleşme değişirse, bilgisayardaki gibi yeniden onay istenir.
- Katalogda olmayan ama TİTCK listesinde bulunan barkodlu ürün, satış fiyatı yazılarak telefondan kataloğa eklenip satıra bağlanabiliyor.
- Tedarikçi, VKN, fatura no, tarih, vade, para birimi, toplamlar ve not telefondan düzeltilebiliyor. Kayıttan sonra kontrol uyarıları pencerede gösterilir.

### Mal kabul

- Faturasız girilen mal, fatura sonradan gelince o girişe bağlanabiliyor: stok ikinci kez artmaz; maliyet, borç, ödeme şekli ve vade faturadan alınır. Miktarlar ürün ürün gösterilir, bağlantı geri alınabilir.
- Mal kabulde ve fatura onayında son kullanma tarihi yaklaşan ürünler uyarılır; süre ay olarak ayarlanır (başlangıçta 6 ay). Tarihi geçmiş ürün ancak onaylanırsa stoğa girer.
- Birimi koli ya da paket olan fatura satırında "1 koli kaç kutu" bir kez girilir, o depo ve ürün için hatırlanır; stok ve birim maliyet kutuya çevrilir, tutar değişmez. Kutu adedi bilinmiyorsa otomatik stok girişi bekler.
- Her kutuyu "paket" yazan depo için "Bu depoda paket = 1 kutu (bütün ürünler)" seçilebilir; otomatik stok girişi o depoda sormadan sürer.

### Satış

- Yanlışlıkla yapılan satış, aynı gün ve kasa kapanmadan Satış İadeleri ekranından tek adımda iptal edilebilir: stok, ödeme, veresiye borcu, puan, hediye çeki ve kasa tutarları geri alınır, satış listede "İptal" olarak kalır. Yazarkasa fişini, POS çekimini ya da Medula/İTS bildirimini program iptal etmez; e-Arşiv faturalı ve SGK reçeteli satış iptal edilemez.
- İadeden sonra ve iade geçmişinden "İade fişi" yazdırılabilir (mali belge değildir).
- Veresiye hesabından seçtiğiniz tarih aralığı için açılış ve kapanış bakiyeli ekstre yazdırılır, PDF ya da Excel olarak alınır.
- Tedarikçinin cari hesabından, seçtiğiniz tarihteki bakiyeyi ve hareket özetini gösteren cari mutabakat yazısı yazdırılır.

### Veri taşıma

- Eski programın SQL Server yedeği (.bak) ve veri dosyası (.mdf) artık doğrudan okunuyor; SQL Server kurmak ya da listeleri tek tek Excel'e aktarmak gerekmiyor.
- Yedeğin tarihi, tabloları ve kayıt sayıları önce gösterilir; ürün, müşteri ve tedarikçi olabilecek tablolar üstte gelir. Seçtiğiniz tabloda sütun eşleştirme, kuru çalıştırma ve geri alma eskisi gibi çalışır.
- 150 MB'tan küçük yedekler sayfadan yüklenir; daha büyükleri Eczam'ın kurulu olduğu bilgisayarda "Klasör seç" ile bulunur.
- Sıkıştırılmış, şifreli, fark ya da eksik parçalı yedeklerde ne yapmanız gerektiği açıkça yazılır.

## [1.14.122]

### Sistem

- Ekran kilitliyken geçilen sayfa, kilit açılınca kendiliğinden yüklenir; "Hata: Ekran kilitli" yazısı kalmaz.

## [1.14.121]

- İki satırlı termal faturalarda miktar, mal fazlası ve ödeme gününe göre vade daha doğru okunur.
- Dövizli faturalarda ürünler ve toplamlar belgenin para biriminde korunur; TL karşılıklarıyla karışmaz.
- Dövizli faturanın stok maliyetine, alış fiyatına ve tedarikçi borcuna TL gibi işlenmesi engellenir.
- "Şimdi yedek al" artık arka planda çalışıyor; büyük veride yedek alınırken kasalar ve diğer ekranlar donmuyor.
- Yedek sürerken tekrar tıklanırsa ikinci yedek başlamıyor, "Bir yedekleme zaten sürüyor" uyarısı çıkıyor.
- Geri yüklemeden önceki güvenlik yedeği bilerek eskisi gibi bırakıldı: geri yükleme yedek bitmeden başlamamalı.

### Fatura

- Parçalı teslimde ödeme şekli ya da vade değişince bütün teslim borçları birlikte güncellenir; toplam borç fatura tutarını aşmaz.
- Cari ters kayıt yapılan fatura yeniden işlenebilir, iptal edilen fatura yeniden yüklenebilir; stok girişi geri alınınca ürünün alış fiyatı da eski hâline döner.
- Aynı belge numaralı iade hem "Depoya İade" hem iade faturasıyla borçtan iki kez düşülmez.
- Mal önce faturasız girildiyse faturasını stoğa alırken program uyarır ve onayınızı ister; otomatik stok girişi bu durumda bekler.
- Fotoğraftan okunan ya da elle girilen faturada toplamın altında yazan iskonto artık ürünlerin birim maliyetine dağıtılıyor; önceden maliyet olduğundan yüksek yazılıyordu. Önceki girişlerin maliyeti değişmez.
- Vergi numarası farklı olan depo, adı benziyor diye artık seçilmiyor. Yalnız adıyla bulunan depoda "adla eşleşti, kontrol edin" yazıyor.
- Fatura listesinde, aylık toplamlarda ve Excel'de her para biriminin toplamı ayrı yazılıyor, mükerrer belgeler toplama girmiyor. İptal edilen faturalar ve geri alınan girişler fiyat önerilerinde ve depo karşılaştırmasında kullanılmıyor.
- Telefonda bir fatura satırını düzenleyince faturadaki satırların PSF değerleri artık silinmiyor.
- Başka bir cihaz faturayı değiştirdiğinde telefon güncel hâli kendiliğinden yeniler; "Faturayı onayla" ve ödeme şekli ikinci denemede çalışır.
- Stoğa alırken ürünü eşleşmeyen satırlar adıyla sayılır ve eşleştirmenin önce bilgisayarda yapılması gerektiği açıkça yazılır.
- Bilgisayar kapalıyken telefon uygulaması birkaç saniyede kayıtlı kopyayı açar; fatura bildirimleri ve düğmeleri İngilizce de çevrildi.

### Satış

- Sepetteki kutu sayısından fazla karekod artık satışa bağlanmaz; kasada adet azaltılınca en son okutulan seri listeden çıkarılır ve size söylenir.
- Tamamı ya da bir kısmı sadakat puanıyla ödenen satışın iadesinde, iade edilen kısım oranında puan geri verilir; birden çok kısmi iade toplamda kullanılan puandan fazlasını vermez.
- İlaç bitiş hatırlatması gönderilemezse dönem "hatırlatıldı" sayılmaz; hata görünür ve yeniden deneyebilirsiniz.
- Hatayla biten sabah İTS kontrolü aynı gün 30 dakika arayla en çok 3 kez kendiliğinden yeniden denenir; ayrıca "Hatalı kontrolü yeniden dene" düğmesi eklendi. Kasa özeti büyük veride daha hızlı açılır.

## [1.14.120]

- İki satırlı termal faturalarda miktar, mal fazlası ve ödeme gününe göre vade daha doğru okunur.
- Dövizli faturalarda ürünler ve toplamlar belgenin para biriminde korunur; TL karşılıklarıyla karışmaz.
- Dövizli faturanın stok maliyetine, alış fiyatına ve tedarikçi borcuna TL gibi işlenmesi engellenir.

## [1.14.119]

- Satış ekranı: 1024 piksel genişlikteki ekranlarda ve dar pencerede toplam ile "Satışı Tamamla" düğmesi kaydırmadan görünür.

## [1.14.118]

- Düzeltme: sipariş listesi yenilenirken başka sayfaya geçilince arka planda oluşan hata giderildi.

## [1.14.117]

- Alış kokpitinde açık faturalar, kontrol adımları, kayıtlı karekod sayıları ve son alış maliyeti değişimi birlikte görülebilir.
- Tedarikçi kampanyaları eklenebilir, düzenlenebilir ve sonlandırılabilir; faturadaki mal fazlası girilmiş koşullarla karşılaştırılır.
- Tedarikçinin alış önerisinden mevcut sipariş taslağına ve faturanın mevcut onay, sayım ve stok giriş ekranlarına geçilebilir.
- Alış kokpitinde tutar, tarih, mal fazlası ve tedarikçi kartı görünümü düzenlendi; zam günü fiyat listesi yüklemesi düzeltildi.
- Kronik ilaç takvimi düzenli hastalarla açılır; bütün tahminler ayrıca seçilebilir. Sık kullanılan işlemler görünür, diğerleri Diğer menüsündedir.
- İTS sabah kontrolünde eski liste uyarısı eklendi ve kontrol geçmişi yedek kapsamına alındı; satış ekranındaki küçük dokunma hedefi büyütüldü.
- Her şube için sabah stok kontrolünü açıp saatini seçebilirsiniz. Kontrol, kaydettiğiniz İTS listesini kullanır; canlı İTS sorgusu yapmaz.
- Yeni, devam eden ve kapanan farkları geçmişiyle görebilir, olası nedenin ilgili ekranına geçebilirsiniz. Yeni farklar bildirim merkezinde gösterilir.
- Hastalar menüsüne ilaç bitişlerini, stok eksiklerini ve kayıtlı rapor bitişlerini gösteren günlük takvim eklendi.
- Doz ve kutu günü yoksa en az üç alımın aralığından tahmin yapılır; geciken hastalar ayrıca görülebilir.
- İzinli hatırlatma, siparişe ekleme, erteleme ve takibi bırakma işlemleri takvimden yapılabilir.
- Satış ekranında ödeme türlerini büyük düğmelerle seçebilir, nakit alınan tutarı ve para üstünü toplamın yanında görebilirsiniz.
- Telefonda sepet aramanın hemen altında; toplam ve tamamlama düğmesi görünür, asistan için ayrı yer bulunur.
- Nakit para üstü kuruş hassasiyetinde hesaplanır; hızlı indirim kayıtlı sınıra uyar ve art arda tıklamalar ikinci satış oluşturmaz.
- Stok menüsüne beklenen artışa göre stok değeri ve nakit sınırına uygun ön alım önerileri gösteren Zam günü hazırlığı ekranı eklendi.
- Öneriler onayla mevcut sipariş taslağına aktarılabilir; hesap fiyatı ve stoğu değiştirmez.
- Fiyat listesi yükleme, değişen ürünlerin raf etiketlerini seçme ve CSV/Excel indirme bağlantıları eklendi.

## [1.14.116]

### Fatura

- Mal fazlası (MF) belirsiz satırlar artık onay öncesi kontrol listesinde; MF girilmeden ya da kontrol edildi diye işaretlenmeden fatura onaylanmaz.
- Bedelsiz satır birleştirilen e-faturalarda uyarılar doğru satır numarasını gösterir.

## [1.14.115]

- Düzeltme: ilaç bitişi ve depo iade listelerini hazırlayan arka plan işi veritabanı bağlantısını sonucu göndermeden önce kapatıyor; aynı anda yapılan kayıt artık ara sıra "database is locked" hatası almıyor.

## [1.14.114]

### Fatura

- XML faturada ürün adındaki "10 + 5 MG" gibi doz yazıları artık bedava kutu sayılmıyor; maliyet ve kâr doğru hesaplanıyor.
- Mal fazlası yalnızca satır notundan veya ayrı bedelsiz satırdan okunur; belirsiz kalırsa uyarı çıkar ve mal fazlasını elle girmeniz istenir.

## [1.14.113]

### Fatura

- Yerel fatura okuma, para simgesiyle birleşen tutarları kalem ve toplam hesaplarıyla doğrular; KDV toplamını daha iyi tanır.
- Kısa Türkçe ay adları ve gün vadeli ödeme bilgileri okunur; bedelsiz ürünler mal fazlası olarak korunur.
- Belge iskontosu ve özet satırlarının ürünlere karışması önlenir.

## [1.14.112]

### Fatura

- KDV dahil sütunlu faturalar, sıfır KDV dahil, stok maliyetiyle uyumlu KDV hariç fiyatlara çevrilir.
- Fiyat farkı faturalarında fark fiyatı ve ödenecek toplam okunur; ilgili alış faturasıyla bağlantı kurulur.
- İki satırlı termal kalemler ve Türkçe harfli fatura numaraları okunur; belirsiz veriler kontrol için işaretlenir.

## [1.14.111]

### Fatura

- Yerel fatura okumada MF, iskonto, KDV, tutar ve PSF sütunları ayrılır; bölünmüş ürün adları ve üç satırlı termal kalemler okunur. Kuruşlar doğru yuvarlanır, kadraj dışındaki değerler boş kalır.
- Satıcı VKN’si alıcıdan ayrılır; genel iskonto, net matrah, Türkçe aylar ve nakit/kart ödemeleri tanınır. Belgedeki tek e-fatura numarası, yapay zekânın yalnız rakamlardan oluşan seri numarasını tamamlar ve kaynağı gösterilir; harfli numaralar, e-fatura numaraları ve kullanıcı düzeltmeleri korunur.
- İade belgelerinin türü ve nedeni okunur; ilgili alış faturası yalnız aynı şubede güvenle eşleştiğinde bağlanır. İade faturalarının alış olarak stoka alınması engellenir.

## [1.14.110]

### Fatura

- Sistem ekranından depo kurallarının kaynak faturalarını ve son öğrenilme zamanını görebilir, yönetici olarak tek kuralı kapatabilir ve son sıfırlamayı bir kez geri alabilirsiniz.
- Fatura başına yapay zekâ modeli, bildirilen tokenlar ve başarısız çağrılar; Sistem ekranında ise aylık kullanım toplamı gösterilir. Kullanım kayıtları ve öğrenme sıfırlamasını geri alma bilgisi yedeğe dahildir; eski yedekler de yüklenebilir.
- Token fiyatlarını model başına TL olarak kendiniz girebilirsiniz. Fiyatlar boş başlar; eksik fiyat veya kullanım bilgisiyle maliyet hesaplanmaz.

## [1.14.109]

### Fatura

- Termal faturalarda alt satıra taşan kalem tutarı, miktar, fiyat ve iskonto hesabıyla doğrulanarak okunur; KDV oranı tutar sanılmaz.
- İskonto hücresi boş olan termal kalemlerin miktarı, fiyatı ve KDV oranı birlikte okunur.

## [1.14.108]

### Fatura

- Telefonda Fatura Tara ekranındaki “Çevrimdışına hazırla” düğmesiyle yerel okuma dosyalarını indirebilir, ilerlemeyi ve dosya boyutunu görebilirsiniz.
- Hazırlık tamamlanınca faturayı internet olmadan yerel OCR ile okuyabilirsiniz. Web panele gönderim için bağlantı gerekir; güncellemeden sonra yeniden hazırlayın.
- Depolama alanı yetersizse veya indirme kesilirse açıklayıcı bir uyarı gösterilir ve yeniden deneyebilirsiniz.

## [1.14.107]

- Otomatik güncelleme, indirme ve yedek sonrasında satış veya stok çalışması varsa bekler; uygun gece saatlerinde yeniden dener.
- Yönetici, bekleyen güncellemeyi “30 dakika ertele” düğmesiyle erteleyebilir ve sonraki denemenin en erken zamanını görebilir.
- Erteleme gece aralığını aşarsa güncelleme sonraki geceye bırakılır.

## [1.14.106]

### Fatura

- Faturadaki PSF ile katalog satış fiyatı arasında bir kuruştan büyük fark varsa eski fiyat, yeni fiyat ve değişim yüzdesi gösterilir. Uyarı otomatik stok kabulünün sonucunda da görünür.
- Yönetici ve eczacılar, kayıtlı fatura satırındaki PSF’yi mal kabul ekranından tek tıkla katalog satış fiyatına uygulayabilir. İşlem geçmişe kaydedilir; fiyat kendiliğinden değiştirilmez.

## [1.14.105]

### Fatura

- Fatura listesindeki yardımcı yazıların açılış sırasında soluklaşması giderildi; gündüz ve gece görünümünde metinler ilk andan itibaren okunaklı kalır.

## [1.14.104]

### Fatura

- Onaylı fatura otomatik stoğa alınırken VKN ile eşleşen kayıtlı tedarikçinin borcu da oluşturulur; aynı işlem tekrarlandığında stok ve borç çoğalmaz.
- Mal kabulde “KDV hariç” seçimi yalnızca ürün maliyetini değiştirir. Tedarikçi borcu, faturanın KDV dahil ödenecek tutarına göre hesaplanır; kısmi teslimlerde kuruş farkları korunur.
- Peşin faturada ilk teslim, tam borç ve aynı tutarda ödemeyi bir kez oluşturur; stok girişi geri alındığında ikisi birlikte geri alınır.

## [1.14.103]

### Fatura

- Mal fazlası farklı okunduğunda depo öğrenmesi tamamlanmış sayılmaz; farklı ve geçerli ETTN kimlikleri yanlışlıkla aynı kabul edilmez.
- Karekod metnindeki eczane vergi ve kimlik numarası dış okumadan önce kaldırılır; deponun numarası korunur.
- Sayfa sınırını aşan PDF yüklemeleri açık uyarıyla durdurulur; eksik sayfa görüntüsü bulunan taranmış PDF faturaları onaylanamaz.

## [1.14.102]

- Ağır listeler okunurken oturumun hızlı yanıt verdiğini denetleyen testin zamanlamaya bağlı hatası giderildi.
- Yoğun aday listeleri hazırlanırken kasanın yanıt vermesi iyileştirildi.
- Fiş görüntüsünün aydınlatma düzeltmesi hızlandırıldı.
- İki sekme, dövizli satış ve mobil oturum testlerinin güvenilirliği artırıldı.

## [1.14.101]

### Fatura

- Mobil mükerrer belge uyarısındaki mevcut faturayı açma düğmesi, tema değişirken de okunaklı kalır.
- Telefonda fatura gönderiminin ilerlemesi, sonucu ve hataları ekranda görünür kalır. Hata olursa taslağınızı yeniden gönderebilir veya silebilirsiniz.
- Daha önce yüklenen belgelerde mevcut faturayı açabilirsiniz. Son faturalar listesinde bu kayıtlar “Mükerrer belge” olarak gösterilir; tutar ve gecikmiş ödeme sayılarına eklenmez.

## [1.14.100]

### Fatura

- Fatura listesi yenilenirken arama alanındaki yazı, odak ve imleç konumu korunur.
- Arama sırasında otomatik liste yenilemesi yazmaya ara verilene kadar bekler.
- Fatura listesi yenilenirken sonuç kartı, arama alanı ve odağı korunarak kendi sayfasında oluşturulur.
- Fatura listesi yenilenirken arama odağı, dosya yükleme kilidi ve ilerleme göstergesi korunur.
- Yenilenen listeye sürükleyip bırakarak belge yüklemeye devam edebilirsiniz.
- Mükerrer belgeler artık ayrı ad ve rozetle gösterilir; mevcut faturayı doğrudan açabilirsiniz.
- Mükerrer belgeler toplam tutar, KDV ve onay bekleyen sayısına katılmaz.
- Yükleme kabul edildiğinde ve arka planda okuma tamamlandığında açık fatura listesi kendini yeniler.

## [1.14.99]

### Fatura

- Çok satırlı faturalarda satırların yuvarlanmasından kaynaklanan küçük toplam farkları gereksiz uyarı oluşturmuyor; sınırı aşan farklar gösteriliyor.
- Yerel okuma ile yapay zekâ karşılaştırmasında satır tutarlarına miktara bağlı kuruş payı uygulanıyor; miktar farkları denetlenmeye devam ediyor.

## [1.14.98]

### Fatura

- Mal fazlası ve kısmi teslimlerde kuruş hesabı, iskontolu fatura okumalarında net matrah seçimi düzeltildi.
- Matrah ve KDV toplamı tutmayan faturalar ile mal girişi olmayan belge türleri için stok aktarım kontrolü güçlendirildi.
- Tekrar okuma, iki sekmeden onay, stok girişini geri alma ve parti/SKT tutarlılığı sentetik testlerle güvenceye alındı.

## [1.14.97]

- A4 faturalarda tablo üstündeki adres ve müşteri bilgileri ürün kalemi sayılmaz; geçerli kalem bulunduğunda miktarsız satırlar elenir.
- Tire sonrası boşluk içeren fatura ve vade tarihleri okunur; farklı vade günleri bulunan kalemlerde en uzun vade esas alınır.

## [1.14.96]

- Üç ek A4 fatura düzeninde ürün miktarı, net fiyat, KDV ve toplamlar yerel olarak okunur.
- Kesik satır tutarları net fiyatla tamamlanır; açık vade tarihi veya ilk satırın vade günü kullanılır.
- Küçük yuvarlama farkları KDV hariç toplama eşitlenir; kurum iskontosu ve perakende satış fiyatı ilgili sütunlardan okunur.

## [1.14.95]

- Fatura numarası, tarih ve toplam eşleştiğinde kayıtlardan birinde VKN eksik olsa da aynı e-faturanın tekrar okunması tespit edilir; farklı VKN'li faturalar ayrı tutulur.

## [1.14.94]

### Fatura

- Aynı faturanın tekrar okunması, ETTN ve fatura numarasındaki benzer karakterler veya eksik VKN nedeniyle gözden kaçmaz.
- Aynı depo, tarih ve tutardaki farklı numaralı faturalar kaydı engellemeden mükerrerlik uyarısı gösterir.
- Satır kontrolleri birim fiyat yuvarlamasını ve iskontosu uygulanmış net fiyatları dikkate alarak gereksiz uyarıları azaltır.

## [1.14.93]

- Termal faturalarda tarih ayraçlarının bozuk okunduğu geçerli tarihler artık tanınıyor.
- Depo fişlerinde KDV hücresinin I, l veya | okunması kalemin kaybolmasına yol açmıyor.

## [1.14.92]

- Termal faturalarda sunucu okumasındaki bozuk fiyat hücreleri ürün satırını kaybettirmez; okunamayan fiyat boş bırakılır.
- Açıkça yazılmış vade tarihi, ortalama vade tarihinden öncelikli alınır.
- Tedarikçi öğrenmesi, okumada vergi numarası bulunamadığında faturada kayıtlı numarayla ilerler.

## [1.14.91]

### Fatura

- Fatura okuma için yalnız sentetik verilerle 80 saniyelik Türkçe demo senaryosu eklendi.
- Ayrı ve yeni bir demo dizininde 10 örnek fatura, ürün ve stok hazırlayan güvenlik kontrollü betik eklendi.

## [1.14.90]

### Fatura

- Program kapanırken yarıda kalan fatura okumaları, yeniden açılışta taslak ve sayfalar korunarak kontrol durumuna alınır. “Okuma yarıda kaldı; yeniden okutun.” uyarısı gösterilir; belge kendiliğinden yapay zekâya tekrar gönderilmez.
- Aynı fatura için okuma sürerken ikinci bir yeniden okuma başlatılması engellenir.

## [1.14.89]

### Fatura

- Fatura okuma doğruluğunu izlemek için 12 sentetik belge ve alan bazında kıyas raporu eklendi.
- Kişisel bilgi maskesinin ad, adres, telefon ve TC bilgisini kapatırken fatura numarası, satıcı vergi numarası ve toplamları koruması denetleniyor.

## [1.14.88]

- Güncelleme öncesi yedeğin, şema güncellemesinden sonra ayrı bir veritabanına eksiksiz geri yüklenmesi otomatik olarak sınanıyor.
- Yedek alınırken arka planda rapor kuyruğuna yazılması da veri bütünlüğü provasına dahil edildi.

## [1.14.87]

- Şubeler arası fatura, stok ve satış erişimi ile kasiyer yetkilerinin otomatik güvenlik testleri genişletildi.
- Yapay zekâ kapalıyken veya bağlantı anahtarı yokken onaylı fatura yüklemesinin dış hizmete gönderilmediğini denetleyen testler eklendi.

## [1.14.86]

- Termal fişlerde eksik okunan PSF boş bırakılır, ürün ve doğrulanabilen fiyat bilgileri korunur.
- Termal fişlerde tablo üstündeki bilgiler ve miktarsız, boş ya da sıfır tutarlı gereksiz satırlar ürünlere eklenmez.
- 16 karakterli e-fatura numaralarında tarama sırasında karışabilen harf ve rakamlar gereksiz fark uyarısı oluşturmaz.

## [1.14.85]

### Fatura

- Depo termal fişlerinde (PSF/DSF tablolu) genel toplam, KDV ve KDV hariç tutar artık sağ sütundan doğru okunuyor.
- Fişin alt kısmındaki özet satırları (Mal Bedeli, iskonto, KDV) ürün satırı olarak eklenmiyor; miktar, birim fiyat ve zincir iskonto (28+5) okunuyor.
- Öğrenen okuma: yerel okuma geçerli bir e-fatura numarası bulduğunda, yapay zekânın bozuk okuduğu numara fark sayılmıyor.

## [1.14.84]

### Fatura

- Öğrenen okuma sunucuda fişi tarayıcıdaki yerel okumayla aynı satır düzeninde okur: termal depo fişinde fatura no, toplam, KDV ve ürün satırları doğru gelir.
- Fatura numarası olarak 16 karakterli e-Fatura/e-Arşiv numarası, fişteki diğer uzun numaralardan önce seçilir.

## [1.14.83]

### Güncelleme

- Programın içinden "Şimdi güncelle" ile yapılan güncellemeden sonra Eczam artık kendiliğinden yeniden açılıyor; kurulum sonucu güncelleme geçmişine doğru yazılıyor.
- Sunucu açılışındaki gereksiz "ECZAM_ENV tanınmayan bir ayar" uyarısı kaldırıldı.

## [1.14.82]

### Fatura

- Kurulu uygulamada fatura okuma ve kişisel bilgi maskesi, yerel okuyucu dosyası eksik olduğu için sessizce düşük kaliteli okumaya geçiyordu; eksik dosya kuruluma eklendi.
- Yerel okuyucu yüklenemezse artık kayıtlara tek satırlık net bir uyarı yazılıyor.

## [1.14.81]

### Güncelleme

- Çalışan eczanede "Şimdi güncelle" artık yedek doğrulamasında takılmıyor; yedek bozuksa güncelleme yine durur.

## [1.14.80]

### Fatura

- "Yapay zekâ ile oku" ile yüklenen faturalarda öğrenen okuma artık çalışıyor: aynı depodan gelen faturalar yerel okumayla karşılaştırılıp depo kuralları öğreniliyor.
- Depo öğrenildikten sonra tutarlı okunan faturalar yapay zekâya gönderilmeden yerelde okunuyor; tutarsızlık görülürse yine yapay zekâya soruluyor.

## [1.14.79]

### Güncelleme

- Güncelleme kurulduktan sonra eski sürüm "yeni sürüm" diye önerilmiyor; sürüm bilgisi her zaman kurulu sürümle karşılaştırılıyor.

## [1.14.78]

### Sistem

- Eczam yeni sürümü artık kendiliğinden kurabiliyor: gece 02:00–05:00 arasında, kasada işlem yokken önce yedek alıp güncelleniyor.
- Sistem Durumu > Güncelleme bölümünden yönetici "Otomatik güncelleme" ya da "Elle güncelleme" seçebilir ve saat aralığını değiştirebilir.
- Aynı sürüm iki kez kurulamazsa otomatik deneme durur ve uyarı gösterilir; elle güncelleme her zaman kullanılabilir.

## [1.14.77]

### Fatura

- Fotoğrafı çekilen faturada isim kutusu artık yalnız alıcının kişi adının üstüne konur; fatura numarası ve satıcı başlığı okunur kalır.

## [1.14.76]

### Fatura

- Fotoğraftan okunan e-arşiv faturalarda fatura numarası artık kapatılmıyor; TC ve telefon numaraları yine gizli kalıyor.
- Satır tutarları KDV hariç yazılmış faturalarda yanlış "ödenecek tutardan farklı" uyarısı verilmiyor.

## [1.14.75]

- Başlatma, sağlık kontrolü ve durdurma işlemleri artık web/.env dosyasındaki port ayarlarını kullanıyor.

## [1.14.74]

### Fatura

- Faturanın karekodu hatalı basılmışsa (satıcı numarası alıcıyla aynı, matrah ile KDV ters) okunan değerler kullanılır ve uyarı gösterilir.
- "Fatura No" yazmayan e-arşiv faturalarda E-Arşiv No fatura numarası olarak alınır.

## [1.14.73]

### Fatura

- Yan ya da ters çekilmiş fatura fotoğrafı artık okunuyor: sayfanın yönü kendiliğinden bulunup düzeltiliyor.
- Yapay zekaya gönderimde kişisel bilgiler düzeltilmiş sayfada bulunup kapatılıyor; gönderilen sayfa düz duruyor.

## [1.14.72]

### Fatura

- Öğrenilmiş bir depodan gelen faturada toplamlar tutmazsa okuma artık yapay zekâyla yeniden kontrol ediliyor; eczanenin kendi vergi/TC numarası satıcı numarası olarak alınmıyor.
- "KDV'siz Toplam" artık KDV sanılmıyor; satırlarda farklı vade günleri varsa en uzun vade alınıyor; yalnız "E-Arşiv No" yazan faturalarda numara bu satırdan okunuyor.
- Faturanın üzerine elle "Ödendi" yazılmışsa fatura peşin (ödendi) işaretleniyor ve "Faturada elle 'Ödendi' yazıyor" notu görünüyor; ödeme şeklini değiştirerek geri alabilirsiniz.

## [1.14.71]

### Fatura

- Termal depo fişinde satıcı VKN'si, fatura no ve fatura tarihi daha sağlam okunuyor; bozuk okunan "Fatura No" satırı artık maskelenip kaybolmuyor.
- Faturada yalnız İrsaliye tarihi varsa fatura tarihi olarak alınıyor (uyarıyla) ve vade günü varsa vade tarihi hesaplanıyor.

## [1.14.70]

### Fatura

- Aynı fatura fotoğrafı yeniden yüklenince "Bu belge daha önce yüklenmiş." uyarısı çıkar ve mevcut faturayı açma düğmesi gelir.

## [1.14.69]

### Fatura

- Fatura önce bilgisayarda okunur; yapay zekâya yalnız program emin olmadığında sorulur. Program her cevaptan depo bazında öğrenir ve bir depoda son 3 fatura tam tutunca o depo için yapay zekâya sormayı bırakır.
- Sistem → Güvenlik'te yapay zekâ kontrolü "Her zaman / Yalnız emin değilse / Kapalı" seçilebilir; depo başına öğrenme durumu görünür ve sıfırlanabilir.

## [1.14.68]

### Fatura

- Yapay zekâya giden fatura kopyasında kişisel bilgiler artık eğik çekilmiş fotoğrafta ve termal fişte de bulunup kapatılıyor (yerel PP-OCR okuması).
- Yalnız alıcının adresi, telefonu, e-postası, TC ve VKN'si siyahla kapanıyor; satıcı VKN'si, fatura no, tarih, ETTN, kalemler ve toplamlar okunur kalıyor.
- Eczacı adı gibi kişi adlarının üstü beyazla siliniyor ve yerine ayarlardaki eczane adı yazılıyor (ad yoksa "ECZANE").

## [1.14.67]

### Fatura

- Faturadaki bütün sayılar artık tabloya yazılıyor: mal/hizmet toplamı, KDV oranına göre matrah ve KDV, vade günü ile satırdaki PSF; fatura panelinde görünür ve düzenlenebilir.
- Satır toplamı, matrah ile KDV'nin toplamı ya da vade günü faturadakiyle tutmuyorsa ilgili alan işaretlenir.

## [1.14.66]

### Fatura

- "Yerel OCR ile oku" artık daha isabetli bir okuma motoru (PP-OCRv5) kullanıyor: Türkçe harfler, barkodlar ve tutarlar fotoğraftan daha doğru okunuyor; eğik çekilmiş fotoğraflar da satır satır doğru diziliyor.
- Okuma internetsiz, bu bilgisayarda yapılır ve ekranı dondurmaz. Eski tarayıcılarda önceki okuma motoru kendiliğinden devreye girer.

## [1.14.65]

### Fatura

- Fotoğrafı çekilen faturada kişisel bilgi maskesi düzeldi: siyah kutular artık sayfanın yanlış yerlerine düşmüyor; fatura no, tarih, satıcı VKN'si ve ETTN kapanmadığı için yapay zekâ okuması bunları yeniden okuyabiliyor.
- Alıcı bilgilerinde eczane adının altındaki eczacı adı, açık adres, TC, telefon ve e-posta kapatılıyor.

## [1.14.64]

- Yapay zekâ ile fatura okuma ve ürün rehberi "okunamadı" hatası veriyordu; düzeltildi.

## [1.14.63]

- Yeni kurulumda program ilk kez daha hızlı açılıyor (boş veritabanında yaklaşık yarım saniye daha kısa).

## [1.14.62]

### Fatura

- "Yerel OCR ile oku", telefonla koyu zeminde çekilmiş buruşuk ve soluk depo fişlerini artık okuyabiliyor: fiş kırpılıp büyütülüyor, gölge ve eğiklik düzeltiliyor.
- Fişteki "Toplam", "Genel", "Kdv", "Vade" gibi alt satırlar artık ürün sanılmıyor; "2.494,05" gibi tutarlar tam okunuyor, alt satırda sayıları olan ürün satırları da tanınıyor.
- Miktarı ve fiyatı olmayan satırlar "Hesaplanan" toplama katılmıyor ve kontrol için işaretleniyor; fotoğraf kalite kontrolü, kadrajın içindeki fiş için yanlışlıkla "köşe görünmüyor" demiyor.
- Gürültülü okunan fiş fotoğraflarında bozuk yazılmış "Genel", "Kdv", "Tarihi", "Vade" etiketleri ve "1.358, 02" gibi tutarlar tanınıyor; çizgi ve tarih kırıntıları ürün satırı olmuyor. Toplamlar birbirini tutmazsa alan boş bırakılıp uyarılıyor, her alan kontrol için işaretli geliyor.

## [1.14.61]

### Fatura

- Faturadaki belge iskontosu toplam kontrolünde hesaba katılıyor; iskonto sonrası girilen tutarlar artık "toplam tutmuyor" uyarısı vermiyor.
- Ödeme şekli belirsiz faturada stoğa alınırken kullanılan varsayılan vade faturada da görünüyor; ödeme şekli kendiliğinden değişmiyor. Liste süzgeci "Ödenmemiş (vadeli + haftalık)" olarak netleşti, geçersiz süzgeç değerleri hata veriyor.
- Mal kabulde sayı olmayan adet "adet sayı olmalı" diye bildiriliyor. Kasiyer artık tedarikçi iletişim ve vade bilgilerini göremiyor.

## [1.14.60]

### Fatura

- Bilgisayardan yüklenen fatura fotoğrafı ya da PDF'indeki e-Fatura / e-Arşiv karekodu artık okunuyor; tedarikçi VKN'si, fatura no, tarih, ETTN ve toplamlar karekoddan dolduruluyor.
- "Yerel OCR ile oku" düğmesi de sayfadaki karekodu arıyor; aynı ETTN'li fatura ikinci kez kaydedilmiyor.

## [1.14.59]

### Fatura

- Stok girişi geri alınan ya da ters işlem yapılan faturanın borcu artık yalnızca kendisini kapatıyor; başka faturalar yanlışlıkla "ödendi" görünmüyor.
- Ödeme takvimi, gecikmiş/bu hafta süzgeçleri, yaklaşan vadeler ve tedarikçi açık faturaları geri alma sonrasında gerçek borçları yeniden doğru gösteriyor.

## [1.14.58]

### Fatura

- Okutulan faturalar peşin, vadeli ve haftalık ödemeli olarak kendiliğinden ayrılıyor; neye dayanarak karar verildiği onay ekranında yazıyor ve isterseniz değiştirebilirsiniz.
- Peşin fatura tedarikçi hesabına borç ve ödeme olarak birlikte işleniyor; vadeli ve haftalık borçlar açık kalıyor. Tedarikçiye varsayılan ödeme şekli ve haftalık ödeme günü girilebiliyor.
- Faturalar ekranına ödeme şekli süzgeci ve "Gecikmiş", "Bu hafta ödenecek" hızlı süzgeçleri, Ödemeler sekmesine 4 haftalık ödeme takvimi, ana sayfaya ve telefona "Yaklaşan ödemeler" eklendi.
- Yanlışlıkla stoğa alınan bir faturanın stok girişi artık "Stok girişini geri al" düğmesiyle geri alınabiliyor: ürünler stoktan düşülür, tedarikçi borcu ters kayıtla kapanır, kayıt silinmez.
- Ürünlerden satılan varsa geri alma yapılmaz ve hangi ürünün yetmediği yazılır.
- Geri alınan fatura düzenlenip yeniden stoğa alınabilir ya da iptal edilebilir.

## [1.14.57]

### Fatura

- Telefondaki fatura ayrıntısından "Cariye işle", "İptal et" ve "Stok girişini geri al" yapılabiliyor; her biri onay ister ve sonucu bildirir.
- Telefonda faturayı stoğa alırken bağlantı koparsa yeniden denemek aynı kaydı verir, stok iki kez girmez.
- Telefona "Depo cari" ekranı eklendi: deponun bakiyesi ve son hareketleri görülür.

## [1.14.56]

### Fatura

- Yanlışlıkla stoğa alınan bir faturanın stok girişi artık "Stok girişini geri al" düğmesiyle geri alınabiliyor: ürünler stoktan düşülür, tedarikçi borcu ters kayıtla kapanır, kayıt silinmez.
- Ürünlerden satılan varsa geri alma yapılmaz ve hangi ürünün yetmediği yazılır.
- Geri alınan fatura düzenlenip yeniden stoğa alınabilir ya da iptal edilebilir.

## [1.14.55]

- Kontrol bekleyen (uyarılı) fatura artık tedarikçi hesabına işlenmiyor; önce kontrol edip onaylamanız isteniyor.
- Faturayı tek seferde teslim alırken cari borç, faturadaki ödenecek tutarla kuruşu kuruşuna aynı oluyor.
- Mal kabulde kesirli adet (örneğin 2,5) girilirse "adet tam sayı olmalı" diye açık uyarı veriliyor.
- Yeni sürüm çıkınca üst menüde **Yeni sürüm** düğmesi görünüyor; neler yeni olduğunu okuyup yönetici hesabıyla tek tıkla güncelleyebilirsiniz. Program önce yedek alır, indirilen dosyayı doğrular ve kendiliğinden yeniden açılır.
- Sistem Durumu sayfasına **Güncelleme** bölümü eklendi: kurulu ve son sürüm, son kontrol zamanı ve güncelleme geçmişi.
- Eczam güncellendiğinde telefonda kısa bir "Eczam güncellendi" bildirimi çıkıyor.

## [1.14.54]

- Destek sayfasındaki güncelleme listesi artık program sürüm notlarından geliyor ve en yeni sürümü gösteriyor.
- Güncelleme açıklamaları düzeltildi: kurulum sihirbazıyla kurulan programda yeni kurulum dosyasını indirme, doğrulama ve çalıştırma adımları anlatılıyor.

## [1.14.53]

### Fatura ve stok

- Okunan alış faturaları doğrulandıktan sonra ürünler, mal fazlası, parti ve SKT bilgileriyle şube stoğuna otomatik ekleniyor. Web ve mobilde bu seçenek kapatılabiliyor.
- Mükerrer faturalar, eşleşmeyen ürünler, tutarsız miktarlar ve geçersiz belgeler otomatik stok girişini engelliyor. Bir satırdaki kayıt hatasında tüm stok hareketleri geri alınıyor.
- Fatura KDV ve döviz okuması, büyük Excel raporları ve telefon bağlantısı tanısı iyileştirildi (GitHub #498 ve #499).

## [1.14.52]

### Eczam Asistan

- Telefonda sohbet geçmişi ayrı kayıyor. Klavye açıldığında yazma alanı ve gönder düğmesi görünür kalıyor.
- Tablolar kartlara dönüştürülüyor. Raporun ardından “Ney?” ile kısa bir açıklama isteyebilir veya “Son 7 gün?” ile dönemi değiştirebilirsiniz.
- Stok, satış ve alış faturası özetleri Eczam’da hazırlanıyor. Dış hizmetten yorum almak için ayrıca onay gerekiyor.
- Eksik fatura tutarları sıfır sayılmıyor. Bilinen tutarlar ara toplam olarak gösteriliyor, farklı para birimleri ayrı tutuluyor.

### Fatura okuma ve veri taşıma

- Telefondaki yerel okuma ve dış hizmet seçimleri birbirini kapatıyor. Yeniden okumada yalnız başlık bulunursa eski ürün satırları korunuyor.
- Boşluklu binlik ayırıcılar, ödenecek tutar ve para birimi daha doğru okunuyor. QR kodundaki eksik KDV sıfır sayılmıyor.
- SQL dökümlerinde şema adları, Türkçe karakterler ve değişen sütun sırası korunuyor. Eksik satırlar aktarımı durduruyor. SQL sunucusu değişince eski veritabanı seçimi ve parola temizleniyor.

## [1.14.51]

### Hız

- Fatura listesi 50’şer kayıt yükleniyor. Çok kalemli faturalar önce önizlemeyle açılıyor, kalemlerin tamamı düzenleme istendiğinde yükleniyor.
- Küçük ürün listelerinde ve stok analizinde bekleme azaltıldı. Yedek kontrolü ve telefonda uzun raf sayımları hızlandırıldı.

### Faturalar

- Alış panelinde faturalar, ödemeler ve borçlar birlikte görülebiliyor. Tedarikçiye ve ürüne göre alış fiyatları ve harcamalar grafiklerde incelenebiliyor.
- Arşivde parti, tutar ve belge içeriğine göre arama yapılabiliyor. Ürünün bağlı olduğu faturalar görülebiliyor.
- Depo ekstresi farklarına sorumlu ve not eklenebiliyor, depo için mesaj taslağı hazırlanabiliyor. İade ve fiyat farkı faturaları kaynak belgeye, gider faturaları ilgili gider kaydına bağlanabiliyor.
- Tedarikçi ödemeleri vade sırasıyla açık faturalara dağıtılabiliyor. Artan tutar avans olarak kaydediliyor ve daha sonra açık faturalara ayrılabiliyor. Mal kabul ekranında miktar ve tutarların gösterimi düzeltildi.

### Görünüm

- Üst menü, ana sayfa, stok, hızlı satış ve gelen fatura ekranları yenilendi. Gelen faturalarda listenin yanında belge ayrıntıları açılabiliyor.
- Onay pencereleri, bildirimler ve ekranın üzerinde duran düğmeler düzenlendi. Form alanları ekran okuyucular için adlandırıldı. Ana sayfadaki miadı yaklaşan ürün sayısı düzeltildi.

### Telefon

- Bilgisayardaki “Telefonu Bağla” ekranında bağlantı denetlenebiliyor ve karekodla eşleştirme yapılabiliyor. Bilgisayarın adresi değişince uygulama yeniden bağlanmayı deniyor. Bağlantı sorunları için neden ve çözüm adımları gösteriliyor.
- iPhone uygulamasına yerleşik barkod okuyucu eklendi. Satış fişi düğmesi, açılış ekranı ve telefon ekranlarında yazıların okunabilirliği iyileştirildi.
- Fatura taslağı telefonda saklanıyor. Bağlantı kesilirse gönderim daha sonra yeniden denenebiliyor.
- Raf sayımında tam ekranda birden çok karekod okutulabiliyor. Okumalar önce telefonda saklanıyor, bağlantı gelince gönderiliyor. Aynı kutu iki kez sayılmıyor ve geçersiz miat bilgileri kontrol için ayrılıyor.
- Birden fazla telefon ayrı rafları aynı anda sayabiliyor. İlerleme bilgisayardan izlenebiliyor, raflar ayrı ayrı teslim ediliyor ve stok yetkili onayından sonra güncelleniyor. Miat ve sayım farkları incelenebiliyor, fark çıkan ürünler yeniden sayılabiliyor.
- Rafı seçmek için bilgisayarda karekodlu raf etiketi hazırlanabiliyor. Raf sayımı ve telefon bağlantısı için kullanım kılavuzları eklendi.

### Diğer

- Veri taşımada aranacak yer seçilebiliyor ve kaynağın neden bulunamadığı görülebiliyor. Aktarımdan önce kayıtlar incelenebiliyor, bilgi türü seçilebiliyor ve mevcut stoku koruma seçeneği kullanılabiliyor.
- Satış fiyatı girilmemiş ürünün satışı engelleniyor. Kasa kapanışı, rapor çıktıları ve sayım listesindeki gösterimler düzeltildi.
- Kurulumda Eczam’ın Windows oturumu açılmadan başlaması için seçenek eklendi.

## [1.14.50]

### Faturalar

- Fatura tablosunda değişiklikler geri alınıp yeniden uygulanabiliyor. Birden çok satır kopyalanabiliyor, tabloya topluca bilgi yapıştırılabiliyor ve seçili satırlar birlikte düzenlenebiliyor.
- Konumu bilinen bir alana tıklanınca belgedeki ilgili satır işaretleniyor. Yalnızca hatalı satırlar gösterilebiliyor ve hatalar arasında geçilebiliyor. Tablo kaydırılırken fatura toplamı ve hesaplanan fark görünür kalıyor.
- Birden çok belge birlikte yüklenebiliyor. Taslak oluşturmadan önce sayfalar sıralanabiliyor, ayrılabiliyor veya aynı faturada birleştirilebiliyor. Yalnızca başarısız olan belgeler yeniden denenebiliyor.
- Yönetici, şubesi için yapay zekâyla fatura okumaya kalıcı izin verebiliyor. İzin açıkken her belge için ayrı onay sorulmuyor. Gönderimden önce kişisel bilgiler gizleniyor. Bu bilgiler gizlenemezse belge gönderilmiyor.

### Telefon

- Şubenin kalıcı izni açıksa fatura tarama ekranı bunu gösteriyor ve belge başına ayrı onay istemiyor.

## [1.14.49]

### Hız

- Programın açılışı, stok kayıtlarının eşitlenmesi ve ana sayfadaki satış özeti hızlandırıldı. Ana sayfanın diğer kutuları satış ve stok özetini bekletmeden ayrı ayrı yükleniyor.
- Ürün araması ve stok analizindeki uzun listeler hızlandırıldı. Kasada karekodlar okutuldukları sırayla işleniyor. Sayfalar arasında dolaşırken bellek birikmesine yol açan sorunlar giderildi.
- Otomatik yedekleme ve veri aktarımı öncesi yedek arka plana alındı. Müşteri ve ÜTS listeleri hazırlanırken diğer işlemler daha az bekliyor.

### Faturalar

- Kısmi teslimatta ücretli ve bedelsiz kutular ayrı izleniyor. Sonraki teslimler aynı fatura satırına bağlanıyor.
- İade tedarikçi borcunu azaltıyor. Fiyat farkı, belgedeki yönüne göre borcu artırıyor veya azaltıyor. İade miktarı asıl belgeyle kontrol ediliyor.
- Depo ekstresi karşılaştırmasında eksik ödemeler, iadeler ve birden çok karşılığı olan satırlar ayrı değerlendiriliyor. Metni okunabilen PDF ekstreleri de karşılaştırılabiliyor.
- Yüklenen özgün fatura dosyası saklanıyor ve yetkili kullanıcılar faturanın ayrıntısından indirebiliyor. Metinli PDF faturalar doğrudan okunabiliyor.
- Fatura bilgilerinin belgenin neresinden okunduğu kaydediliyor. Okunamayan tutarlar boş bırakılıyor ve çelişen bilgiler kontrol için işaretleniyor.
- Ürün eşleştirmede barkod, tedarikçi ürün kodu ve şubenin önceki seçimleri dikkate alınıyor. Adı benzese bile dozu, biçimi veya ambalajı farklı ürün eşleştirme önerisine alınmıyor.
- Çok sayfalı faturaları gruplamak ve yalnızca okunamayan belgeleri yeniden denemek için hazırlık yapıldı.
- Eksik bedelsiz ürün ve indirimlerin kontrolü eklendi. Gider faturalarını tek gider kaydına bağlamak için hazırlık yapıldı.
- Alış fiyatı geçmişi, depo fiyatları, harcama değişiminin nedenleri, stok fazlası ve kârlılık için yeni hesaplar eklendi.
- Ay sonu alış özetinde önceki rapor korunuyor, sonraki belge değişiklikleri yeni bir rapor olarak saklanıyor. PDF, Excel ve muhasebe paketi çıktıları hazırlandı.
- Fatura bildirimlerine eksik teslimat, fiyat artışı, yaklaşan vade ve benzeri uyarılar eklendi. Asistan penceresine alış özeti ve son alış fiyatı gibi hazır sorular eklendi.

### Görünüm

- Güncellemeden sonraki girişte “Bu sürümde ne değişti” penceresi açılıyor. Sürüm notlarına Sistem sayfasından da ulaşılabiliyor.
- Hafif görünümde açılır pencerelerin ve çubukların geçiş efektleri azaltıldı.

### Etiket programı

- İlaç araması ve aynı biçimdeki ilaçlar arasında seçim hızlandırıldı.

### Telefon

- Raf sayımında birden çok kutunun karekodu okutulabiliyor. Sayım kaydedilip stokla karşılaştırılabiliyor.
- Dar ekranda alt çubuğun örttüğü düğmeler erişilebilir hale getirildi. Bazı küçük düğmelere dokunmak kolaylaştı.
- Fatura bildirimleri telefonda görülebiliyor ve bildirim tercihleri telefondan değiştirilebiliyor. Uygulama arka plandayken bazı kontroller duruyor, ekrana dönünce bilgiler yenileniyor.

### Diğer

- Açık iki sekmeden birinde ürün değiştirildiğinde, diğer sekme kaydetmeden önce değişikliği bildiriyor. Veri aktarımı sırasında diğer sekmenin yanıt vermesini engelleyen sorun giderildi.
- Kasiyere gösterilen satış ve e-arşiv bilgilerinde müşteri kimliği korundu. Başka şubeye ait ölçümlerin silinmesi engellendi.
- Bozuk dosyaları okurken oluşan hatalar ve yedek doğrulamasında ilaç partileriyle ilgili yanlış uyarı düzeltildi.
- Windows’ta çift tıklamayla ikinci bir program kopyasının açılması önlendi. Beklenmedik kapanma sonrası yeniden başlatma düzeni iyileştirildi.

## [1.14.48]

### Diğer

- Bağımlılıklar ve iç düzeltmeler

## [1.14.47]

### Faturalar

- Fatura işlemleri ihtiyaçlarla karşılaştırıldı ve eksikler için bir iş planı hazırlandı.

### Görünüm

- Web panelinde eksik İngilizce çeviriler eklendi.

### Diğer

- Bağımlılıklar güncellendi

## [1.14.46]

1.14.45'ten sonra birleşen 36 değişikliği (#333–#368) toplar.

### Fatura okuma (yerel OCR)

- Alt satıra düşen bilgiler artık kaleme ve faturaya bağlanıyor: toplamlar, fatura numarası, fatura ve vade tarihi, VKN, parti, SKT, barkod/GTIN.
- Ay/yıl biçimli SKT, satır sonundaki yüzde oranları (barkodsuz satırlarda da), etiketli KDV ve iskonto oranları, noktalı birimle yazılan mal fazlası (M.F.) ve satıcı/tedarikçi adı ayrıştırılıyor.
- ETTN ile satıcı kimliği ayrı okunuyor; belge türü ve tarih tanınıyor. Bozuk KDV metninde fatura miktarı korunuyor.

### Alış Faturaları (web)

- Kalem tablosunda Enter ile gezinme, satır bölme ve satır birleştirme.
- Miadı geçmiş SKT için uyarı bayrağı; onay kontrol listesinde de gösteriliyor.
- Aynı fotoğraf ikinci kez gönderilmiyor; açılamayan fatura görseli yeniden deneniyor; fatura kaydı sırasında OCR görünümü korunuyor.

### Telefon

- Fatura kalem kartından düzenleme (parti ve SKT dahil), kalem ekleme ve silme, kalemler penceresinden onaylama ve onaylı faturayı stoğa alma.
- Aynı faturanın telefonda düzenlenmesiyle onaylanması artık çakışmıyor.
- Fatura taslağı ve fotoğrafı işlem sürerken korunuyor; geciken ya da bekleyen kamera oturumu kapatılıyor; ürün araması eklendi.

### Masaüstü etiket programı

- Etiket önizlemesi ve A4 hasta çizelgesi yenilendi; yarım kalan etiket taslağı korunuyor.
- Test baskısı ve geçmişten yazdırma sağlamlaştırıldı.

### Genel

- Uygulama güncelleme geçmişi gösteriliyor.
- Kayıt uçlarında bozuk gövde (dizi, yanlış türde değer) reddediliyor: fatura, sipariş, mal kabul, tedarikçi, depo iade, veresiye, emanet, gider, görev, sayım, kampanya, nöbet, vardiya, çek/senet, kasa, hedef, hatırlatma ve müşteri grubu.

Denenmeyenler: yerel OCR gerçek fatura fotoğraflarıyla, telefon gerçek cihazda, Medula/İTS/ÖKC gerçek bağlantıyla denenmedi.

## [1.14.45]

### Fatura ve mobil

- Web fatura düzenleme ekranına yan fotoğraf önizleme paneli eklendi.
- Yerel OCR artık parti/SKT alanlarını, aynı satırdaki fatura/vade tarihlerini, fatura numarasındaki bölüm boşluklarını ve etiketli toplamları daha doğru okuyor; barkod kontrol hanesi doğrulanıyor.
- XML faturalarındaki parti ve SKT bilgileri stoğa taşınıyor; onay listesinde kuruş farkları ve mükerrer fatura kontrolü doğru tedarikçiyle gösteriliyor.
- Mobil fatura görüntüleyicisinde klavye odağı, yakınlaştırma, kalemleri yeniden yükleme, silinen sayfa karekodu ve parola korumalı PDF / çoklu ZIP bildirimleri iyileştirildi.

### Masaüstü etiket programı

- Etiket ölçüleri otomatik reçete algılamasından ayrıldı; okunamayan Medula reçetesinde form korunuyor.
- Başarısız etiket yazdırma ve A4 çizelge açılış hatalarında geçici PDF dosyaları temizleniyor.

## [1.14.44]

### Fatura ve mobil

- Mobilde fotoğrafları döndürüp sıralayın. Çözünürlük veya kontrast düşükse gönderim öncesi uyarı görünür.
- Yerel OCR ile faturayı okuyun, yükleme ilerlemesini izleyin ve kontrol gereken kalemleri kartlarda inceleyin. Bağlantı hatasından sonra gönderimi aynı taslakla yeniden deneyebilirsiniz.
- OCR sonuçlarında bir kuruşluk toplam farkı da gösterilir. Web paneli, aynı şubenin son alışına göre yüzde 15’i aşan fiyat artışını işaretler.
- Aynı ETTN ya da bağlantı kesintisinden sonra tekrarlanan aynı gönderim ikinci fatura oluşturmaz.

### Masaüstü etiket programı

- A4 ilaç çizelgesinin her sayfasında doz başlıkları tekrarlanır. Uzun adlar kenar boşluklarına sığdırılır.
- Açılmayan yazıcı için hata gösterilir ve başarısız PDF kaydında var olan dosya korunur. Program dar ekranlarda pencereye sığar.

## [1.14.43]

### Hız ve donma

- Depo iadesi onay beklerken aynı düğmeye tekrar basmak ikinci bir onay penceresi açmaz. Vazgeçerseniz iadeyi yeniden başlatabilirsiniz.

### Veri taşıma

- Dosya sütunlarını eşleştirmek için kullandığınız düzeni kaydederken, adını panelin kendi penceresinde girebilirsiniz. Varsa önceki ad hazır gelir.

### Ayarlar

- Yapay zekâ sohbetini kullanmak için yöneticinin Ayarlar'dan Claude anahtarını girmesi gerekir. Bağlantı yoksa sohbet penceresinden komut paletini açabilirsiniz. Yapay zekâ penceresi gerçek Claude bağlantısıyla henüz denenmedi.

### Görünüm

- Silme onayları, bilgi mesajları ve metin girişleri programın kendi penceresinde açılır. Bu pencereleri klavyeyle kullanabilir, Esc ile kapatabilirsiniz. Dar ekranda hızlı satışın üzerindeki pencereye de ulaşabilirsiniz.

### Etiket programı

- Panelde kullanım etiketi satırları otomatik kopyalanamazsa, satırlar bir pencere içinde gösterilir. Buradan elle kopyalayıp masaüstüne aktarabilirsiniz.

### Sistem ekranı

- Yönetici, İşlem Kaydı ekranında yapay zekânın hangi işlemi yaptığını ve kimin onay verdiğini görebilir. Sohbet mesajları işlem kaydına yazılmaz.

### Diğer

- Panelin sağ altından yapay zekâ sohbetini açabilirsiniz. Yetkinize göre stok, fiyat, son kullanma tarihi, sipariş, alış faturası ve satış özeti bilgilerine bakar. Önerdiği sayfayı düğmeye basarak açabilirsiniz.
- Sohbet, yetkinize göre fatura bilgisi, ürün fiyatı veya raf yeri değişikliği önerebilir, sipariş taslağı hazırlayabilir ve eczane içi görev ekleyebilir. Onay kartında neyin değişeceğini görürsünüz. Yalnızca onay verdiğiniz işlemler uygulanır. Hasta, müşteri, reçete ve veresiye kayıtlarına dokunmaz.

## [1.14.42]

### Hız ve donma

- Panel ilk açılışta daha az yükleme yapar. Bir sayfa ilk kez açıldığında hazırlanır ve sonraki geçişlerde o hazırlık tekrarlanmaz.
- Ana sayfa, müşteri listesi, uzun süredir satılmayan ürünlerin raporu ve sipariş önerileri daha hızlı hazırlanır. Stok analizi yapılırken, faturalar dışa aktarılırken veya yedek indirilirken paneldeki diğer işler daha az bekler.
- Bildirim zili her sayfa geçişinde yeniden kontrol yapmaz. Zili açtığınızda bildirimler güncellenir.

### Veri taşıma

- Dosyalardaki barkod, tutar, tarih ve adlar daha doğru okunur. Aynı ürünün farklı partileri ayrı kalır. Aktarım öncesi hangi satırların sorunlu olduğunu görebilir, hata listesini indirebilirsiniz.
- Rapor çıktıları ve sütunlu metin dosyaları da okunur. Tekrarlanan başlık ve toplam satırları atlanır. Dosya satış veya hareket dökümüne benziyorsa uyarı çıkar ve stok aktarımı için elle seçim gerekir. Borç ve alacak ekstresinde aynı kişinin satırları tek açılış bakiyesinde toplanır.
- Kayıtları değiştirmeden aktarımı deneyebilir, dosyadaki toplamlarla işlenecek tutarları karşılaştırabilirsiniz. Aynı dosya yeniden seçilirse uyarı çıkar. Aktarımdan önce yedek alınır. Yönetici, sonradan değişen kayıtları ve mali hareketleri koruyarak aktarımı geri alabilir.

### Ayarlar

- Ayarlar başlıklara ayrıldı ve arama eklendi. Yönetici işletme ve belge yedeği tercihlerini parolalar yer almadan dosyaya alabilir, içe aktarmadan önce değişiklikleri görebilir ve son ayar değişikliklerini inceleyebilir.
- e-Arşiv KDV oranı boş veya hatalı girilirse uyarı çıkar ve eski değer korunur. Kullanım etiketi için seçtiğiniz ölçü bir sonraki açılışta da gelir.

### Görünüm

- Panelin sayfalarında renkler, düğmeler ve yazılar daha tutarlı görünüyor. Durmadan hareket eden süsler ve bulanık arka planlar azaltıldı. Hafif kip ile görsel efektleri daha da azaltabilirsiniz.
- Ana sayfadaki kartlarda arama yapabilirsiniz. Hızlı satışta tam tutarı veya banknotu seçince para üstü hesaplanır.

### Etiket programı

- Yazı yazarken etiket ön izlemesi kısa bir beklemeden sonra yenilenir. Windows'ta kopyalanan metin değişmedikçe yeniden okunmaz. Böylece yazarken ve ilaç ararken program daha az oyalanır.
- Etiketin renkleri ve yerleşimi yenilendi, eczane logosu ayrılan alana sığdırılıyor. Eski etiket kayıtları yıllara göre arşivlenir ve geçmişten yine görülebilir.
- Kullanım talimatı açıkça belirtiyorsa etikette aç veya tok karnına bilgisi gösterilir. Panelin ana sayfasında satış kalemini seçerek o ürünün etiket ön izlemesini görebilirsiniz. Talimatta vakit yazmıyorsa doz kutuları boş kalır.

### Sistem ekranı

- Yönetici hız testi yapabilir, sonucu dosyaya kaydedebilir ve boş disk alanını, bellek kullanımını ve son yedek durumunu görebilir. Yavaş işlemlerin süreleri ayrı bir listede görünür ve liste sıfırlanabilir.

### Diğer

- Başka sayfaya geçtiğinizde satış sepeti ve yarım formlar korunur. Fatura yükleme, rapor hazırlama ve veri taşıma gibi işler sürer. Döndüğünüzde sonucu kendi sayfasında görürsünüz.
- Ctrl+K ile açılan komut paletinden sayfalara gidebilir ve bazı işlemleri başlatabilirsiniz. Kayıt değiştiren işlemler önce ön izleme ve onay ister. Palet, ileride eklenecek yapay zekâ penceresinin temelini oluşturuyor.
- Güncellemeden önce son kayıtları da içeren bir yedek alınır. Yedek alınamazsa program güncellemeyi durdurur.

## [1.14.41]

Etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Yarım kalan iş başka sayfaya geçince kaybolmaz.** Eskiden bir sayfada iş sürerken (kayıt, içe aktarma, fatura yükleme) ya da bir pencere doldurulmuşken başka sayfaya geçince o sayfa tamamen siliniyordu.
  - Süren işlem arkada devam eder. Bitince "işlem tamamlandı" bildirimi çıkar; sayfaya dönünce sonuç ekrandadır.
  - İçine bir şey yazılmış pencere ve form, sayfaya dönünce kaldığı gibi durur.
  - Yarım işi olmayan sayfa eskisi gibi baştan çizilir, yani güncel veri görünür. Aynı anda en çok 5 sayfa saklanır.

## [1.14.40]

Etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Tedarikçiler sayfası telefonda kart olur:** Dar ekranda "Cari Hesap", "Düzenle" ve "Sil" düğmeleri yana kayıp gizleniyordu (cari hesap alış faturalarına bağlı olduğu için telefondan ulaşılamıyordu). Satırlar artık alt alta kart olarak görünür; her alanın adı kartta yazar, düğmeler ekranın içinde kalır. Masaüstü görünümü değişmedi.
- Test: `e2e/tedarikci-telefon.spec.js` (düzeltme olmadan "Cari Hesap" düğmesi 788 pikselde, ekranın dışında kalıyordu).

## [1.14.39]

Etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Depo ekstresi Excel olarak da yüklenir:** Alış Faturaları > "Ekstre karşılaştır" artık `.xlsx` ve `.xls` dosyalarını da okuyor (depolar ekstreyi çoğunlukla Excel gönderir). Excel'in tarih sayıları (45810 gibi) tarihe çevrilir. CSV ve TXT eskisi gibi çalışır. Dosyada başlık satırı ilk 20 satırda aranır; ekstre gibi görünen ilk sayfa kullanılır.

## [1.14.38]

Etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde düzeltme var.

- **Ekstre karşılaştırma telefonda:** Sonuç tabloları telefonda yana kayıyordu; "✍️ Elle gir" düğmesi, Borç ve Alacak sütunları ekranın dışında kalıyordu. Telefonda her satır artık alt alta bir kart: bütün alanlar ve düğme görünür.

## [1.14.37]

Etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Ekstre karşılaştırmasından elle fatura:** "Ekstrede var, sistemde yok" listesindeki her satırda "✍️ Elle gir" düğmesi var. Düğme, tedarikçi, fatura no, tarih ve tutarı ekstreden dolu bir elle fatura açar; geriye yalnızca kalemleri girmek kalır. Ekstrede alacak tarafında olan satır iade faturası olarak açılır.
- Aynı tedarikçinin aynı numaralı faturası zaten varsa ikinci kez açılmaz.

## [1.14.36]

Etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Depo ekstresi karşılaştırma:** Alış Faturaları'nda yeni "📑 Ekstre karşılaştır" sekmesi var.
  - Deponun gönderdiği cari ekstre (CSV ya da TXT) seçilen tedarikçinin faturalarıyla karşılaştırılır.
  - Ekstrede olup sistemde olmayan faturalar (yüklenmemiş olabilir), tutarı farklı olanlar ve sistemde olup ekstrede olmayanlar ayrı listelenir.
  - Faturalar önce fatura numarasıyla eşleştirilir; bulunamazsa aynı tutar ve en fazla 3 gün tarih farkıyla. Belge numarası olmayan alacak satırları ödeme sayılır.
  - Türkçe sayı biçimi (1.234,50), "Borç/Alacak" ya da tek "Tutar" sütunu ve Windows'un Türkçe karakter kodlaması okunur.

## [1.14.35]

- **Etiket programı:** 1366×768 dizüstü ekranlarda "Son Yazdırılanlar" listesi artık görünür.
  - Önceden canlı önizleme sabit 13 satır yer kaplıyordu ve listede yalnızca başlık kalıyordu.
  - Önizleme artık ekranın boyuna göre küçülüyor (en az 5 satır), listede en az 4 kayıt görünüyor.
  - Büyük ekranda değişiklik yok. Etiketin tamamı yine "Büyüt" ile görülebilir.

## [1.14.34]

Etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Fiyat farkı faturası tek tıkla tedarikçi hesabına işlenir.** Fatura ayrıntısında "± Tedarikçi hesabına işle" düğmesi var.
  - Tutar, tedarikçinin cari hesabına fatura hareketi olarak eklenir. Belge numarası ve tarihi faturadan alınır. Vade, faturada varsa ondan, yoksa tedarikçinin vade gününden hesaplanır.
  - Tedarikçi, faturadaki vergi numarasıyla bulunur. Eşleşen kayıt yoksa bir pencerede seçilir.
  - Fatura bir kez işlenir; düğme "✓ Tedarikçi hesabına işlendi" olur ve fatura onaylı sayılır. Hareket Tedarikçiler ekranından silinirse fatura yeniden işlenebilir.
  - Kilitli döneme ait fatura işlenmez.

## [1.14.33]

Etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde ve telefonda yenilik var.

- **Fiyat farkı faturası:** Alış Faturaları'nda yeni belge tipi. Depo, daha önce gelen mal için fiyat farkını faturaladığında kullanılır.
  - Mal gelmediği için stoğa alınmaz; "Stoğa al" kapalıdır, mal kabul de reddedilir.
  - Ürünlerin son alış fiyatı hesabına katılmaz.
  - Toplamlara alış gibi eklenir; özet kartında ayrıca gösterilir.
  - Listede, ayrıntıda ve telefonda "Fiyat farkı" rozetiyle görünür; belge tipi süzgecinde seçilebilir. Excel ve muhasebe paketinde de "Fiyat farkı" yazar.
  - Bildirim merkezindeki "stoğa alınmamış fatura" uyarısında sayılmaz.
  - Borç tedarikçi hesabına kendiliğinden geçmez; Tedarikçiler ekranında fatura hareketi olarak işlenir.

## [1.14.32]

Etiket programının kendisi değişmedi; telefon uygulamasında ve kurulumla gelen Eczam web panelinde yenilik var.

- **Telefon, "Fatura Tara" ekranı:**
  - Son faturalarda iade faturası "İade" rozetiyle görünür; tutarı eksi işaretli yazılır.
  - Ürünleri önceki faturadan kendiliğinden bağlanan faturada "🧠 N ürün önceki faturadan" yazar.
  - Liste artık yalnızca son 10 faturayı ister; eskiden 500 faturayı indirip 10'unu gösteriyordu.
- **Web paneli (sunucu):** Fatura listesi `?limit=` alıyor (1–500). Her faturada önceki faturadan bağlanan kalem sayısı da geliyor (`hafiza_kalem`).

## [1.14.31]

Etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Ana sayfada alış faturası kartları:**
  - Onay bekleyen faturalardan en eski 3'ü ve okunamayan faturalardan 2'si kart olarak görünür. Eskiden yalnızca bir tane görünüyordu, okunamayanlar hiç görünmüyordu.
  - Sayılar artık bütün faturalardan hesaplanır; eskiden son 500 faturaya bakılıyordu.
- **Doğrudan süzülmüş listeye gitme:** Ana sayfadaki "Faturalar" bağlantısı ve bildirim merkezindeki fatura uyarıları, Alış Faturaları sayfasını o durumdaki bütün faturalarla açar. Bu aydan eski bir fatura artık gizli kalmaz; eskiden sayfa yalnızca bu ayı gösteriyordu.
- **Yeni durum seçeneği:** Alış Faturaları sayfasında "Onay bekleyen (hepsi)".

## [1.14.30]

Etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Bildirim merkezinde alış faturası uyarıları** (yönetici ve eczacı; tıklayınca Alış Faturaları açılır):
  - Okunamayan fatura (kırmızı).
  - Onay bekleyen fatura: okunmuş ya da girilmiş, henüz kontrol edilip onaylanmamış.
  - Stoğa alınmamış fatura: 2 günden uzun süredir onaylı ama stoğa girmemiş. İade faturaları sayılmaz.
  - Telefonda İngilizce çevirileri de var.
- **SGK Dönem Kapanışı ve SGK Mali Kalemler:** ay seçici artık bütün satırı kaplamıyor (240 piksel). Dönem durumu rozeti, tanımlı olmayan bir renk sınıfı yerine gri rozetle görünüyor.

## [1.14.29]

Bu sürümde etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Eczam web paneli (kurulumla gelir):**
  - **Alış faturasında ürün adı hafızası:** depolar ürünü kendi adıyla (ve bazen katalogda olmayan barkodla) yazar; eczacı böyle bir satırı katalogdaki ürüne bir kez elle bağlayınca program öğrenir. Aynı tedarikçiden (VKN'ye, yoksa adına göre) gelen sonraki faturalarda aynı ad ya da barkod kendiliğinden bağlanır. Büyük/küçük harf ve boşluk farkı (Türkçe İ/ı dahil) gözetilmez; başka tedarikçide bağlanmaz.
    - Bu satırlarda "🧠 Önceki faturadan" rozeti ve "Unut" düğmesi var: yanlış bağlantı kaldırılır ve o tedarikçi için unutulur.
    - Kaydetmek hafızayı şişirmez; stoğa alma önizlemesi bu bağlantıyı kullanır. Hafıza yedeğe dahil.
  - **Fatura satırları:** "Katalog" rozeti tablonun en sağındaydı ve 1366 px ekranda tabloyu yana kaydırmadan görünmüyordu; artık ürün adının hemen altında.

## [1.14.28]

Bu sürümde etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde düzeltme ve yenilik var.

- **Eczam web paneli (kurulumla gelir):**
  - **İade faturası:** e-Fatura'da tipi "İADE" yazan fatura artık iade faturası olarak kaydedilir. Önceden yalnızca bir uyarı çıkıyor, "Stoğa al" ile stoğa ve tedarikçi borcuna eklenebiliyordu (stok ve borç yanlış artıyordu).
    - İade faturası stoğa alınmaz; ayrıntıda "Stoğa al" yerine pasif "İade faturası · stoğa alınmaz" düğmesi görünür.
    - Listede "↩ İade" rozeti ve "Belge tipi" süzgeci (Alış / İade) var.
    - Özet kartları ve tedarikçi bazında aylık toplamda iade alıştan düşer ("Net toplam"); iade faturaları ayrıca sayılır.
    - Tip, ayrıntıdaki "Belge tipi" alanından elle değiştirilebilir. Excel'de "Belge Tipi" sütunu, muhasebe paketinde "İade faturası" yazar.
    - Depo karşılaştırması ve son alış fiyatı önerisi iade faturalarını saymaz.
  - **Giderler:** tarih süzgecindeki iki kutu etiketsiz ve sayfa genişliğinde alt alta duruyordu. Artık "Başlangıç" ve "Bitiş" etiketli, yan yana; sayfa bu ayla açılır ve tarih değişince liste kendiliğinden yenilenir.

## [1.14.27]

- **Etiket programı:**
  - İlaç güvenlik uyarılarında grup adı artık sözcüğün başında aranır. Önceden B12 ampulü "BETOLVEX" adının içinde "ETOL" geçtiği için ağrı kesici (NSAİİ) sayılıyor, CORASPIN ile birlikte girilince yanlış "ciddi kanama riski" uyarısı çıkıyordu.
  - Toplu reçetede aynı uyarı (ör. iki ağrı kesici) artık bir kez yazılır; önceden ilaç adları ters sırayla ikinci kez sayılıyordu.
  - Yeni bilgi uyarısı: iki kan sulandırıcı (ör. CORASPIN ve PLAVIX) birlikte girilince hastaya kanama belirtilerini sormanız hatırlatılır. Uyarı listesi genel bilgiden yazıldı, resmî bir kaynakla doğrulanmadı.
- **Eczam web paneli (kurulumla gelir):**
  - **Alış faturasında vade tarihi:** e-Fatura'daki son ödeme günü (PaymentDueDate) okunur; fotoğraftan okumada da yapay zekâ faturada yazıyorsa vadeyi alır. Vade fatura ekranında görülür ve düzeltilir, listede ("Vade 15.01.2027", stoğa alınmamış ve vadesi geçmişse "geçti") ve Excel'de görünür, vadeye göre sıralanır. Fatura tarihinden önceki vade uyarı verir.
  - Fatura stoğa alınınca tedarikçi cari hesabına **faturadaki vadeyle** işlenir; faturada vade yoksa eskisi gibi fatura tarihi + tedarikçinin vade günü kullanılır. Stoğa alınmış faturanın ekranında cari durumu (açık / ödendi / vadesi geçti, kalan borç) görünür.
  - Tarihler GG.AA.YYYY yazılır: fatura listesi, mal kabul geçmişi, e-Fatura önizlemesi ve Stok Hareketleri'ndeki kritik stok SKT'si önceden "2027-07-12" biçimindeydi.

## [1.14.26]

- **Etiket programı:** yeni profil (ilk kurulum) artık eczacının kararındaki "☀️ Gündüz" temasıyla açılır; önceden sabit "Güneş" temasıyla açılıyordu. Var olan profiller kendi seçtikleri temada kalır.
- **Eczam web paneli (kurulumla gelir):** Sistem Durumu sayfası ve kurulumdaki `surum.json` programın gerçek sürümünü gösterir; önceden hep "v1.0.0" yazıyordu (`web/package.json` sürümü hiç artırılmıyordu). Artık bir test üç sürümün (`eczane_etiket/__init__.py`, `pyproject.toml`, `web/package.json`) aynı olmasını denetler.

## [1.14.25]

Etiket programının kendisi değişmedi; telefon uygulamasında ve kurulumla gelen Eczam web panelinde yenilik var.

- **Telefon şifresiz bağlanır:** telefon uygulaması eczanenin Wi-Fi'sinde bilgisayarı bulur ve 6 haneli bir kod gösterir. Bilgisayarda oturumu açık kullanıcıya "Telefon bağlanmak istiyor" penceresi açılır; kod aynıysa "İzin ver" denir ve telefon o hesapla şifre sormadan açılır. Oturum süresi (8 saat) değişmedi; süre dolunca telefon kendi anahtarıyla yeniden girer. Şifre isteyen işlemler yine şifre ister.
  - Eşleştirme yalnızca yerel ağdan istenebilir; istek 10 dakika geçerlidir, aynı yerden en fazla 3 bekleyen istek olur.
  - Telefonun anahtarı sunucuda yalnızca özet olarak tutulur. Bağlı telefonlar bilgisayarda "Açık oturumlarım" penceresinde görünür ve kaldırılabilir. Şifre değişince, hesap kapatılınca ya da "Tüm oturumları kapat" denince telefonlar yeniden onay ister.
  - Kullanıcı adı ve şifreyle giriş seçeneği duruyor.
- **Demo kaldırıldı:** telefon uygulamasında "Demo ile dene" düğmesi yok; uygulama demo sunucusuna bağlanmaz, kayıtlıysa siler ve eczanenin bilgisayarını arar. Demo sunucusunda telefon demo hesabıyla kendiliğinden girmez; uygulamadaysa eczane aramasına döner. TestFlight derlemesi artık demoyla açılmaz.

## [1.14.24]

- **Etiket programı:**
  - "Medula Çekim" düğmesi bazı temalarda görünmüyor ya da okunmuyordu; artık her temada okunur.
  - Koyu temayla açılışta "Kullanım Talimatı" ve "Neden Kullanılır" kutuları beyaz zeminde açık yazıyla kalıyordu; artık temanın renklerini alır.
- **Eczam web paneli (kurulumla gelir):**
  - Tutar alanlarına (hediye çeki, özel sigorta, veresiye ve sigorta tahsilatı, kasa hareketi, sayılan nakit) boş, dizi ya da doğru/yanlış değeri gönderilince kayıt artık reddedilir; önceden 0 TL ya da 1 TL sayılabiliyordu. Yazı alanına nesne gönderilince "[object Object]" kaydedilmez.
  - Hata mesajlarındaki tutarlar Türkçe yazılır (ör. "1.234,50 TL").
  - "Hızlı satış" yüzen düğmesi hiçbir sayfada sayfanın son satırını örtmez.

## [1.14.23]

Etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Eczam web paneli (kurulumla gelir):**
  - **SGK reçete grupları:** ana sayfanın altında yöneticiye bugünkü ve bu ayki reçeteler A / B / C grubuna göre adet ve tutarla gösterilir. A: raporlu ilaç içeren reçete (Reçete Kontrol'de "rapor var" işareti ya da müşterinin süresi içindeki, satılan ilaçla eşleşen hasta raporu); B: geri kalan reçeteler. C (kan ürünü, sıralı dağıtım) kayıtlarda ayırt edilemediği için sayı yazılmaz ("—"). Medula'dan gelen reçetede tutar Medula'dan alınır. Şerit "kayıtlara göre (Medula değil)" diye işaretlidir; kural kamuya açık SGK kaynaklarından yazıldı, eczacı Medula fatura dökümüyle karşılaştırmalıdır.

## [1.14.22]

Bu sürümde etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Eczam web paneli (kurulumla gelir):**
  - **Veresiye taksitlendirme (yeni):** Veresiye sayfasında müşterinin "Hesap / Tahsilat" penceresinde yönetici ya da eczacı borcun tamamını veya bir kısmını 2-24 taksite böler (ilk vade ve isteğe bağlı not). Taksitler her ay aynı gün vadelenir (ayın son günü korunur, 31 Ocak → 28/29 Şubat); kuruş farkı son taksite eklenir. Plandan sonra alınan tahsilatlar ve veresiye iadeleri en eski taksitten başlayarak düşülür; her taksit Ödendi, Kısmi, Bekliyor ya da Gecikti olarak görünür. Veresiye listesinde "Taksit" sütunu (geciken tutar ya da bir sonraki vade) ve "Taksiti Geciken" kutusu var; geciken taksit bildirim merkezine düşer. Bir müşterinin aynı anda tek açık planı olur; plan iptal edilebilir (borç değişmez). Kasiyer planı görür ve tahsilat alır, plan kuramaz.
- **Telefon–bilgisayar bağlantısı:**
  - **Güvenlik duvarı izni (yeni):** Kurulum, Windows Güvenlik Duvarında Eczam portlarını (3000 ve 3443; `.env` içinde değiştirildiyse o portlar) açmıyordu; ağ "Ortak" görünüyorsa ya da Windows'un sorusu kapatıldıysa telefon bilgisayarı hiç bulamıyordu. Kurulumun son sayfasında işaretli gelen "Telefonun bağlanabilmesi için Windows Güvenlik Duvarında izin ver" seçeneği yönetici onayı isteyip izni ekler. İzin yalnızca aynı yerel ağdaki cihazlara açılır, internete açılmaz. Başlat menüsünde "Eczam → Telefon Bağlantısına İzin Ver" kısayolu var. Program kaldırılınca izin de silinir.
  - **Telefon uygulaması:** Otomatik taramaya telefon ve bilgisayar paylaşım (hotspot) ağları eklendi (192.168.43.x, 192.168.137.x, 172.20.10.x).
  - **Bekleyen kayıtlar:** Wi-Fi açık ama bilgisayar kapalıyken telefonda bekleyen kayıtlar, bilgisayar açılınca kendiliğinden gitmiyordu. Artık telefon bekleyen kayıt varken dakikada bir bilgisayarı yokluyor ve ulaşınca kayıtları gönderiyor.

## [1.14.21]

- **Kargo etiketi (yeni, etiket programı):** Dosya → "Kargo Etiketi…" (komut aramasında da var). Gönderen (eczane adı, adres, telefon; adres bir sonraki sefer için hatırlanır), alıcı (ad, adres, ilçe, il, telefon), paket sayısı, "Soğuk zincir +2/+8 °C" ve "Kırılır" uyarıları, not. 10x15 cm termal ya da A4'e (kesip yapıştırmak için) basılır; gönderi no Code 128 barkodla yazılır, paket sayısı kadar sayfa çıkar (Paket 1/3, 2/3…). Telefonlar 0 5XX XXX XX XX biçimine getirilir. Alıcı adı formdaki hastadan gelir. Kargo firmasının barkodunun yerine geçmez.
- **Eczam web paneli (kurulumla gelir):**
  - **Banka mutabakatı (yeni):** Rapor → "Banka Mutabakatı". Banka hesabı eklenir, internet bankacılığından indirilen ekstre (CSV/TXT) yüklenir. Okuyucu ";", "," ve sekme ayıracını, "Tarih/Tutar" ya da "Borç/Alacak" sütunlarını, 1.234,56 ve 1,234.56 sayı biçimlerini ve Türkçe karakterli (Windows-1254) dosyaları tanır. Aynı dosya tekrar yüklenince kayıt çoğalmaz. Tutarı ve tarihi (±5 gün) tek bir kayıtla tutan hareket kendiliğinden eşleşir. Adaylar: girişte POS günü (banka %5'e kadar komisyon kesmiş olabilir; fark notta yazar), özel sigorta ödemesi, alınan çek/senet; çıkışta tedarikçi ödemesi (havale/kart), gider, verilen çek/senet. Karşılığı olmayan hareket (banka masrafı, faiz) açıklama yazılarak kapatılır; eşleşme geri alınabilir.
  - **ÜTS bildirim defteri (yeni):** Müşteri & Eczacılık → "ÜTS Defteri". Ürün tipi "Medikal Ürün" olan ürünlerin satışları bekleyen olarak listelenir; iade edilen adet düşer. Liste CSV olarak alınır (ürün no, lot/seri, adet, alıcı TC). ÜTS'de bildirim yapıldıktan sonra satır lot ya da seri no ile "bildirildi" ya da "gerekmez" olarak işaretlenir. Program ÜTS'ye kendisi bağlanmaz.
  - **Kasa:** satış tamamlanınca kasa ekranı yeniden çizilirken hemen başka sayfaya geçilirse eski ekranın kodu yeni sayfada hata veriyordu ("innerHTML" hatası); artık sayfadan çıkıldıysa çizim durur.

## [1.14.20]

Bu sürümde etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Eczam web paneli (kurulumla gelir):**
  - **Dövizli nakit tahsilat (yeni):** Yönetici Kullanıcılar sayfasındaki "Döviz kurları" kartından USD, EUR ve GBP kurunu elle girer ya da "TCMB'den al" ile efektif alış kurunu alır. Kasada nakit ödemede para birimi seçilir; alınan döviz TL'ye çevrilir, para üstü TL verilir. Satış TL yazılır; döviz, cinsi, tutarı ve satış anındaki kurla saklanır. Kasa kapanışında beklenen nakit yalnızca TL'dir; kasada olması gereken döviz ayrıca gösterilir. Muhasebe kasa raporunda "Döviz (TL karşılığı)" sütunu var.
  - **Anlaşmalı özel/tamamlayıcı sigorta (yeni):** Satış → "Özel Sigorta" sayfasında kurum tanımlanır (ad, vergi no, ödeme vadesi). Kasada "Özel sigorta" alanından kurum seçilir, kurum payı ve provizyon no girilir; hasta yalnızca kalanını nakit, kart ya da bölünmüş ödemeyle öder. Kurum payı ciroya dahildir, kasaya girmez; kurumdan alacak olarak izlenir. Kurum sayfasında alacak, tarih aralıklı satış dökümü (CSV) ve kurumdan gelen ödeme kaydı var. İadede kurum payı orantılı olarak alacaktan düşer, hastaya yalnızca kendi payı ödenir. Kasa kapanışı, muhasebe kasa raporu ("Özel sigorta payı" sütunu) ve muhasebe paketi buna göre; ödeme kaydı dönem kilidine uyar.
  - **ÖKC:** kurum payı fişe ayrı ödeme satırı ("ozel_sigorta") olarak gönderilir; gerçek cihazla denenmedi.

## [1.14.19]

Bu sürümde etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Eczam web paneli (kurulumla gelir):**
  - **Hediye çeki (yeni):** Satış → "Hediye Çekleri" sayfasında çek satılır (tutar, nakit ya da kart, isteğe bağlı alıcı ve son kullanma), "HC-XXXX-XXXX" kodu ve barkodlu çek yazdırılır. Kasada "Hediye çeki" alanına kod yazılıp uygulanır; satışın tamamı ya da bir kısmı çekle ödenir, kalan nakit, kart ya da bölünmüş ödemeyle alınır; para üstü kalan tutara göre hesaplanır.
  - **Hesaplar:** çek satışı ciroya sayılmaz, parası kasaya (nakit) ya da POS'a (kart) girer; çek kullanılınca satışın cirosu tam yazılır, kasaya giren nakit/kart çekle ödenen kadar az beklenir. Kasa kapanışı, muhasebe kasa raporu ("Hediye çeki ile ödenen", "Hediye çeki satışı" sütunları) ve muhasebe paketi buna göre. İadede çekle ödenen pay çeke geri yüklenir, kalanı müşteriye ödenir. Kullanılmamış çeki yönetici iptal eder (para bugünün kasasından düşülür). Süresi dolan ya da iptal edilen çek kullanılamaz. Veresiye ve SGK satışında çek kullanılamaz.
  - **ÖKC:** çekle ödenen kısım fişe ayrı ödeme satırı ("hediye_ceki") olarak gönderilir; gerçek cihazla denenmedi.

## [1.14.18]

Bu sürümde etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde yenilik var.

- **Eczam web paneli (kurulumla gelir):**
  - **Dönem kilidi (yeni):** Muhasebe → "🔒 Dönem kilidi". Yönetici muhasebeciye teslim ettiği dönemi kilitler; seçilen güne kadar (o gün dahil) giderler, tedarikçi cari hareketleri, alış iadesi, çek/senet ve alış faturaları eklenemez, değiştirilemez, silinemez; açık dönemdeki kayıt da kilitli bir tarihe taşınamaz. Satış ve mal kabul bugüne yazıldığı için etkilenmez. En geç dünün tarihi kilitlenebilir; kilidi yalnızca yönetici kaldırır.
  - **Stok Analizi:** arama kutusuna yazıp hemen "SKT takibi" ya da "Kategori / Tedarikçi" sekmesine geçince gecikmeli arama ürün listesini o sekmenin üstüne çiziyordu; düzeldi. Dönem hızlı değiştirilince eski dönemin geç gelen sonucu yenisinin üstüne yazılmıyor.

## [1.14.17]

Bu sürümde etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde düzeltme ve yenilikler var.

- **Eczam web paneli (kurulumla gelir):**
  - **Mal kabul:** siparişe bağlı olmayan aynı fatura numarası (aynı tedarikçi) ikinci kez stoğa girmiyor; ekranda "Yine de stoğa kaydedilsin mi?" sorulur. "Kaydet" çift tıklamada iki kez gönderilmiyor (#224).
  - **Kör kasa kapanışı (yeni ayar):** Kullanıcılar → Yetki Ayarları'ndan açılır. Açıkken kasiyer, kasadaki nakdi saymadan önce sistemin beklediği tutarı ve kapanıştan sonra farkı görmez, X raporunu açamaz; fark eczacı ve yöneticiye görünür. Varsayılan kapalı.
  - **SKT (miad) etiketi:** Raf Etiketleri'nde "SKT (miad) etiketi" seçilince ay/yıl ve parti no girilip seçili ürünler için son kullanma tarihi etiketi basılır (karekodu olmayan ürünler için).

## [1.14.16]

- **Eczane Etiket:**
  - **Reçete yapıştırma (Hızlı Yapıştır):** Medula ekranındaki "Doktor Adı Soyadı:", "Hekim Adı:", "Uzm. Dr. …", "Hasta T.C. Kimlik No:", doğum tarihi, cinsiyet, reçete türü, branş, telefon, adres, rapor no gibi başlık satırları artık ilaç sayılmıyor (eskiden doktorun ya da hastanın bilgisiyle etiket taslağı çıkıyordu). "Tanılar:" tanı olarak okunuyor (#221).
  - **Gösterge paneli (F11):** koyu temalarda öngörü yazıları ve kart rakamları, açık temalarda soluk kart başlıkları okunmuyordu; renkler tonu korunarak okunur hale getirildi (#221). Öngörülerde yüzde eki sayıya uyuyor ("%50'si", "%40'ı"); 20 işlemden azla "en yoğun saat / ek personel" önerisi yapılmıyor; "PAROL" ile "Parol" en çok basılanlarda tek ilaç sayılıyor (#222).
- **Eczam web paneli (kurulumla gelir) — Alış Faturaları:**
  - **Elle giriş:** barkod okutunca (ya da yazınca) katalogdaki ürünün adı ve bu eczanenin o ürünü son aldığı faturadaki birim fiyat, iskonto, KDV oranı ve birim dolar; okuyucunun Enter'ı imleci miktara geçirir. Ürün adıyla katalogda aranabilir, listeden seçilince aynı bilgiler dolar. Tutar (miktar × fiyat − iskonto) ve KDV kendiliğinden hesaplanır; elle yazılan tutar ezilmez. "Toplamları satırlardan doldur" fatura toplamlarını satırlardan doldurur. Tedarikçi, Tedarikçiler listesinden ve önceki faturalardan seçilir; VKN boşsa dolar. Elle açılan faturada tarih bugünle başlar.
  - **Liste:** seçili tarih aralığında yüklenen ama fatura tarihi başka döneme düşen faturalar için uyarı ve "Tarih süzgecini kaldır" düğmesi (eskiden yüklenen eski tarihli fatura listede kayboluyordu).
  - **Güvenlik:** stoğa alınmış (mal kabule bağlı) fatura ve okunmakta olan fatura silinemiyor; ekranda bu faturalarda "Sil" düğmesi yok. Okuma sürerken silinen faturaya okuma sonucu yazılmıyor.

## [1.14.15]

Bu sürümde etiket programının kendisi değişmedi; kurulumla gelen Eczam web panelinde düzeltme ve yenilikler var.

- **Eczam web paneli (kurulumla gelir):**
  - **Ana sayfa (banko tahtası):** Medula/İTS kapalıyken "bağlı" yazmıyor (yalnızca canlı modda ve ayarlar tamamsa "canlı mod"); sahte "#İTS", "doğrulandı", "termal etiket hazır" yazıları kaldırıldı. Satış kartı gerçek tutarı, kalem sayısını, ödeme tipini, yerel saati ve satanı gösteriyor. Günün özeti (ciro, satış, aylık hedef, stok uyarıları, Yapılacaklar) geri geldi. Kasiyer yetkisi olmayan bilgiyi istemiyor. F5 sayfayı yeniden yüklüyor. Açık emanetler artık görünüyor (#215 ve sonrası).
  - **Hızlı satış:** ana sayfadan barkod okutarak ya da adla ürün eklenip "Alınan" tutara göre para üstü hesaplanıyor; "Satışa aktar" ile ürünler kasadaki sepete geçiyor. Kasada nakit ödemede de "Nakit alınan → Para üstü" var.
  - **Kullanım etiketi:** 50×30 ve A4 etikette 4 bölmeli doz çizelgesi (SABAH | ÖĞLE | AKŞAM | GECE); ana sayfada seçili satış için "Kullanım etiketi" ve F10.
  - **Emanet:** açık emanet için karşı eczaneye tek tıkla WhatsApp ya da SMS (hazır metin; eczacı gözden geçirip gönderir).
  - **Kasa:** okutulan karekodlu kutudan daha yakın SKT'li parti stokta varsa sorulur.
  - **Reçete Kontrol:** reçete rengi rozeti (kırmızı, mor, turuncu, yeşil; kataloga bağlı ilaçlardan), stoktaki partisi 30 gün içinde dolan ilaç için SKT uyarısı, tek tıkla muadil karşılaştırma.
  - **Görünüm:** gece modunda ve klasik görünümde okunmayan yazı kalmadı; "Turuncu" renk seçeneği kaldırıldı; 1440 pikselden dar ekranda sağ panel çekmece; telefonda sayfa başlığı kesilmiyor; indirim yokken "-0,00 TL" yazmıyor; ekran kilitliyken oturum biterse şifre iki kez sorulmuyor.

## [1.14.14]

- **Doz çizelgesi etikete basılır:** "Doz çizelgesi" işaretliyse 50×30, 60×40 ve 80×50 termal etikette talimatın altına 4 bölmeli çizelge (SABAH | ÖĞLE | AKŞAM | GECE) basılır. Yeri önceden ayrılır: talimat yazısı küçülür, alt bant (eczane adı) ezilmez. Daha önce çizelge hiç basılmıyordu.
- **Canlı önizleme:** aynı çizelge önizlemede de görünür (siyah çerçeve, dolu bölmede koyu başlık). Barkod değeri yoksa önizleme uydurma barkod numarası göstermez.
- **Sayısız talimat:** "Gerektiğinde sürünüz" gibi sayı içermeyen talimat çizelgeye "sabah 1" yazmıyordu; artık boş kalır.
- **Okunmayan düğmeler:** "Eczam v3 (Gece)" temasında koyu zemin üstünde koyu yazılı düğmeler (Majistral, Hesaplar, Dashboard, Ayarlar, Test Etiketi, doz düğmeleri, hızlı talimatlar…) ve "Eczam v3 (Gündüz)" temasında koyu yeşil "Yazdır (F12)", "Medula Çekim", "Büyüt" düğmeleri okunuyor. Tema uygulanırken her düğme ve yazının zeminine göre kontrastı denetlenir (en az 4,5); yetmeyen yazı siyah ya da beyaza çekilir. Her tema için test var.
- **Koyu temalar:** uyarı çipleri, açılır kutular ve zaman çipleri artık yalnızca "Gece Nöbeti" temasında değil, bütün koyu temalarda koyu renk alır (temada "is_dark" alanı).
- **Durum şeritleri:** taslak ve güvenlik uyarısı şeritleri ile durum çubuğu yazısı koyu temada parlak açık zemin göstermez.
- **Tema adı:** siyah-mavi OLED temanın adı "OLED Gece" oldu; bu temayı seçmiş profiller kendiliğinden yeni ada geçer.
- **Varsayılan tema:** yeni kurulumda varsayılan tema yeniden "☀️ Gündüz" (eczacının kararı beklenirken güvenli seçim).
- Etiket PDF'inde uyarı satırındaki emoji (bazı yazıcılarda kutu çıkıyordu) "!" oldu.

## [1.14.13]

- **Doz ızgarası:** "Günde 2x1,5" talimatı ızgarada "1/5" (beşte bir) görünüyordu; artık "1,5". "2x0,5" de "½" görünür.
- **Geçmiş:** tarih süzgecinde bitiş günü seçilince o günün kayıtları listeye gelmiyordu; düzeldi.
- **Dosyalar:** ilaç listesi, geçmiş ve profil dosyaları yazılırken hata olursa eski dosya bozulmaz; bozuk dosyanın kopyası saklanır.
- **Geçmiş dosyası:** elle düzenlenip alanlarına yanlış türde değer yazılmış (ör. hasta adı sayı, uyarılar liste değil) geçmiş kayıtları pano ve gün sonu özetini çökertmez; kayıtlar okunurken toparlanır.
- **Profiller:** profil düzenlenirken kimliği silinip profilin kaybolması önlendi; bozuk PIN kaydı programı çökertmez.
- **Etiket:** boşluksuz çok uzun bir ilaç adı ya da parti/SKT satırı etiketten taşmaz.
- **Eczam web paneli (kurulumla gelir):**
  - **Veresiye:** tahsilat düğmesine iki kez basınca ya da bağlantı tekrar gönderince tahsilat iki kez yazılmaz.
  - **Çek/senet:** `0,001 TL` sunucu hatası vermez; iade edilmiş belge doğrudan tahsil edilemez.
  - **Kasa kapanışı:** kapanıştan sonra gelen satış ve iade, kayıtlı kapanışa göre fark olarak görünür.
  - **Satış iadesi:** indirimli satışta parça parça iade ödenen tutarı aşmaz (1,01 TL'lik satışa 1,02 TL iade); karma ödemede kuruşlar doğru kanala düşer.

## [1.14.12]

- **Yedekleme:** yedek dosyası yazılırken hata olursa (disk dolu, kilitli dosya) yarım yedek kalmaz, eski yedek bozulmaz. Geri yükleme yarıda kalırsa önceki dosyalar geri konur; bozuk sıkıştırılmış arşiv anlaşılır hata verir.
- **Z raporu ve fiş PDF'i:** PDF yazılırken hata olursa eski dosya bozulmaz. Gece yarısında alınan Z raporunda tarih ile saat birbirini tutar. Bozuk geçmiş kaydı Z raporunu çökertmez.
- **Tutarlar:** fişte ve fiyat hesabında kuruşlar doğru yuvarlanır (10,125 TL → 10,13 TL); bozuk ya da eksi fiyat/adet eksi tutar üretmez.
- **Eczam web paneli (kurulumla gelir):**
  - **Transfer:** iptal edilen transfer teslim alınınca hedef şubeye stok eklenmez.
  - **Emanet:** kısmi iade ile mahsup birlikte yapılınca iade sayısı yanlış görünmez. Yanlış partiden stok düşülmez. Aynı kapanış iki kez stok hareketi yazmaz.
  - **Depoya iade:** aynı iade belgesi iki kez stoktan düşülüp cariye yazılamaz. Stok yetmezse iade kaydedilmez. Düğmeye iki kez basmak iki iade açmaz.

## [1.14.11]

- **İlaç Rehberi küçük ekranda:** pencere en küçük boyuta (860×560) inince alttaki "bu bilgiler genel özettir" uyarısı tamamen kayboluyordu; artık her boyutta en altta görünür. Hesaplar sekmesinde çocuk dozu kartının son alanı ve sonucu kesiliyordu; sekme artık kaydırılabilir.
- Küçük ekranlı bilgisayarlarda (ör. 1024×600) İlaç Rehberi ekrandan büyük açılmaz.
- **Profil PIN kodu:** PIN penceresinde "İptal"e basınca ya da pencere kapatılınca profilin PIN kilidi siliniyordu; artık hiçbir şey değişmez.
- **İlaç listesi güncellemesi:** güncelleme yarıda kesilirse (ağ hatası, zaman aşımı) yerel ilaç listesi yarım listeyle eziliyordu; artık eski liste korunur. API'den büyük harfle gelen Türkçe form adları (ŞURUP, KAPSÜL) şablonlarla eşleşir.
- **Gösterge:** "Bugünkü hasta" sayısında "İsmail" ile "ismail" iki ayrı kişi sayılıyordu; düzeldi.
- **Stok:** miktar kutusu boş, harf ya da eksi bırakılınca program hata veriyordu; artık uyarı çıkar. Türkçe Excel'den kaydedilen (noktalı virgüllü, Windows-1254) stok CSV dosyaları okunur; okunamayan dosyada hata mesajı çıkar. Kimliği eksik stok kaydı her açılışta yeni kimlik alıp SKT/düzenle/sil işlemlerini bozuyordu; düzeldi.
- **Geçmiş:** "Sıfırla" tarih süzgecini de temizler; CSV dışa aktarma kilitli dosyada çökmez.
- **Eczam web paneli (kurulumla gelir):** sayım, müşteri isteği, sadakat ayarları, tedarikçi vadesi, vardiya notu, dolap sıcaklığı, duyuru ve reçete okumada yanlış türdeki değerler (ör. 0 adet, boş sayım) artık sessizce kabul edilmiyor.

## [1.14.10]

- **Yabancı dilde etiket talimatı (çeviri) doğru dozu yazar:** "Günde 2x1,5" İngilizcede "1 dose", "Günde 12x1" "1 time a day" olarak çevriliyordu. Artık kesirli ve birimli dozlar ("2x1,5", "3x1/2", "3x yarım ölçek", "8 saatte bir 2 tablet") doğru çevrilir; talimatta miktar yazmıyorsa miktar uydurulmaz.
- **Açlık/tokluk yanlış eklenmez:** "Doktorun önerdiği şekilde" içindeki "tok" ya da "İlaç bitene kadar" içindeki "aç" yüzünden çeviriye "After meals" / "Before meals" ekleniyordu; artık yalnızca tam sözcük olarak aranır.
- BÜYÜK harfle yazılmış talimatlarda "İÇİLECEK", "ÇİĞNENECEK", "DAMLATILACAK" gibi uygulama şekilleri tanınır.
- **Eczam web paneli (kurulumla gelir):** Reçete Kontrol'de "Medula reçetelerini otomatik kontrol et" anahtarı (varsayılan kapalı; yalnızca canlı Medula ile).

## [1.14.9]

- Etiket programında değişiklik yok; bu sürüm kurulumdaki **Eczam web paneli** için:
  - **Stok Analizi:** geçen yılın aynı dönemiyle karşılaştırma ve "Geçen yıl daha çok" etiketi (mevsimsel hatırlatma); kategori ve tedarikçi bazında görünüm (Excel'de iki yeni sayfa).
  - **Bildirim merkezi:** "Bu hafta yeni stok uyarısı": bu hafta yeni bitecek / tükenen ve SKT riskli ürünler (eczacı ve yönetici görür).

## [1.14.8]

- Etiket programında değişiklik yok; bu sürüm kurulumdaki **Eczam web paneli** ve telefon uygulaması için:
  - **Telefonda Fatura Tara:** PDF fatura yükleme, son faturalarda küçük resim ve dokununca tam ekran görüntüleyici (sayfa, büyüt, döndür).
  - **Stok Analizi:** "Sipariş önerisi" düğmesi; bitecek ya da süzülen ürünlerden, seçilen gün kadar yetecek miktarda, en ucuza alınan depoya göre taslak sipariş (eldeki stok ve yoldaki siparişler düşülür).
  - **Ana sayfa:** "Yapılacaklar"da stok durumu (bitecek / tükenen, SKT riski, satmayan).

## [1.14.7]

- Etiket programında değişiklik yok; bu sürüm kurulumdaki **Eczam web paneli** için:
  - **Çapraz satış:** reçetedeki tanı ve etken maddeye, reçetesiz müşteride yaş grubu, şikâyet ve kronik hastalığa göre katalogdaki reçetesiz ürünlerden öneri; kaçınma kuralları ve etkileşim listesine takılan ürünler "kaçınılacak" olarak gösterilir. Hazır kurallar doğrulanmamıştır, eczacı düzenler.
  - **Alış faturaları:** tedarikçi bazında aylık toplam; fatura ayrıntısında klavye kısayolları (Ctrl+S, Ctrl+Enter, Alt+N, Esc).

## [1.14.6]

- **İlaç güvenliği uyarıları Türkçe büyük harfte de çalışır:** ilaç adı Türkçe klavyeyle ya da Medula'dan BÜYÜK harfle gelince ("MAJEZİK", "COUMADİN", "KLACİD") "İ" harfi yüzünden ilacın sınıfı bulunamıyor, örneğin kan sulandırıcı + ağrı kesici "ciddi kanama riski" uyarısı hiç çıkmıyordu. Artık yazımdan bağımsız eşleşir.
- **Eczam web paneli (kurulumla gelir):** Reçete Kontrol'de bekleyen numaralar Medula'dan doldurulur; Medula uyarıları ve "hangi branş hangi raporu yazar" başvuru sayfaları; görevlere etiket (SGK ret, Rapor bitiyor, Eksik ilaç, Doktor aranacak, Veresiye, Acil) ve "Bu reçeteden görev oluştur"; ekrandan kural ekleme düzeldi.

## [1.14.5]

- **Bozuk ayar dosyaları programı durdurmuyor:** `profiles.json` elle değiştirilmiş, yarım kalmış ya da beklenmeyen biçimdeyse program açılışta çöküp hiç açılmıyordu. Artık kullanılabilen profiller korunur, kullanılamayanlar atlanır, hiç yoksa varsayılan "Eczanem" profili açılır; bozuk dosyanın bir kopyası `profiles.json.bozuk` adıyla saklanır. Yanlış türdeki PIN kaydı PIN sorgusunu çökertmez.
- Personel listesi (`staff.json`), talimat şablonları (`templates.json`), ilaç API ayarı (`api_config.json`) ve ilaç listesindeki kullanım sayacı (`drugs.json`) da bozuk ya da yanlış biçimli dosyada çökmeden varsayılana döner.

## [1.14.4]

- **Medula pano izleyicisi BÜYÜK harfli Medula metnini tanır:** Medula ekranındaki başlıklar ("T.C. KİMLİK NO", "TESLİM ALAN", "İLAÇ ADI", "KULLANIM PERİYODU") büyük harfle kopyalanınca "İ" harfi yüzünden eşleşmiyor, reçete otomatik yakalanmıyordu. Artık Türkçe harf kuralıyla karşılaştırılıyor.
- **Çok büyük pano metni:** panoya Excel sayfası ya da günlük dosyası gibi çok büyük (200.000 karakterden uzun) bir metin kopyalanınca izleyici onu her 800 ms'de baştan taramaz ve reçete saymaz.
- **Tedavi bitiş tarihi:** kesirli ve birimli dozlar doğru hesaplanır. "3x1/2" günde 3 tablet sayılıp bitiş tarihi erken basılıyordu (30 tablette 10 gün yerine artık 20 gün); "2x1,5", "günde 2 defa yarım", "2x1 ölçek" (100 ml şurupta 50 gün yerine 10 gün) ve "3x yarım ölçek" de düzeldi. Okunamayan talimatta eski davranış sürer.

## [1.14.3]

- **Hızlı Yapıştır (reçete metni):** yalnızca sıra numarası ("1.", "2)"), listede olmayan bir barkod, çizgi ya da tutar olan satırlar artık adı boş ilaç olarak listeye düşmüyor. Medula'dan ya da başka yerden kopyalanan metindeki görünmez karakterler (BOM, yön işaretleri) temizleniyor; bu yüzden eşleşmeyen ilaçlar artık eşleşiyor ve etikete görünmez karakter gitmiyor. İlaç eşleştirmesi Türkçe harf kuralıyla yapılıyor.

## [1.14.2]

- **Etikette Türkçe büyük harf:** kullanım şekli, tanı şeridi ve eczane adı büyütülürken "i" harfi noktasız basılıyordu ("GÜNDE IKI KEZ", "ENFEKSIYONU", "ŞIFA ECZANESI"). Artık "GÜNDE İKİ KEZ", "ENFEKSİYONU", "ŞİFA ECZANESİ". Önizleme, teslim fişi, gün sonu özeti ve hasta mesajı da düzeldi. Etiket dili İngilizce ya da Almanca seçilmişse o dilin kuralı uygulanır.
- **Aramalar:** hasta ve stok aramasında büyük/küçük ve Türkçe harf farkı gözetilmez; "ışık" yazınca "IŞIK YILDIZ", "ali celik" yazınca "ALİ ÇELİK" bulunur. Aynı hasta iki farklı yazımla iki ayrı kişi sayılmaz.

## [1.14.1]

- **Ayarlar penceresi:** başlığı "Etiket Programı Ayarları" oldu (eczane programıyla karışıyordu). Sekme adları kısaldı, dar pencerede yarım kesilmiyor. Yazıların arkasındaki farklı renkli kutular gitti. "Kapat" düğmesi pencere kısa kalsa da görünür. Özet sekmesi kaydırılabilir. Pencere ekran boyutuna göre açılır.
- Etikette saklama koşulu yazısı barkodun üstüne binmez (60x40 mm etikette çakışıyordu).

## [1.14.0]

- **Doz aşımı ve etkileşim uyarıları güvenilir hâle geldi:**
  - Adı Türkçe büyük harfle yazılmış ilaçlarda ("KLACİD", "LİPİTOR", "DİAFORMİN", "İBUPROFEN") hiçbir uyarı çıkmıyordu; düzeltildi.
  - Kullanım şekli elle yazılırken ya da doz düğmeleriyle değişince de doz aşımı denetlenir (eskiden yalnızca ilaç seçilirken bakılıyordu).
  - "2x1,5", "3x1/2", "günde 2 defa yarım", "8 saatte bir 2 tablet", "3x5 ml" biçimleri okunur (eskiden "1,5" 1 sayılıyor, "saatte bir" hiç okunmuyordu).
  - İlaç dozu doğru okunur: "875/125 MG" 875 mg (eskiden 125), "1 G" 1000 mg, "0,5 MG" 0,5 mg (eskiden 5). Şurupta "mg/5 ml" hesaba katılır.
  - Adda doz yazmıyorsa 500 mg varsayılır ve uyarıda bu açıkça belirtilir; damla, puf ya da dozu bilinmeyen şurupta tahmin yürütülmez.
- **Uyarı şeridi:** aynı uyarı iki kez yazılmaz; en ağır uyarı (KRİTİK) başta gelir; sığmayanlar için "+2 uyarı daha" yazar (eskiden ilk üçten sonrası sessizce gizleniyordu). Düzeyler Türkçe. Ses yalnızca uyarı değişince çalar. Şerit sola yaslı ve pencere genişliğine göre satır kırar.
- **Üst menü:** dar pencerede sığmayan bölümler yarım kesilmek yerine "⋯" menüsüne taşınır ("Dashboard" yarım görünüyor, "Gün Sonu" hiç görünmüyordu).

## [1.13.0]

- **Uydurma tutar kaldırıldı:** program ilaç fiyatı tutmadığı hâlde her etiketi 95 TL sayıp "günlük ciro" gösteriyor, hastaya verilen fişe de aynı tutarı yazıyordu. Artık tutar ve ciro yalnızca kayıtta gerçek fiyat varsa görünür.
  - Dashboard'un ilk kartı "Bugünkü hasta" sayısını gösterir; "Ciro" grafiği ve "Tutar" sütunu fiyat yokken gizlenir.
  - F9 fişi "İlaç Teslim Fişi" oldu: ilaç, kullanım şekli, adet; altında "mali belge değildir" notu.
  - "Z-Raporu" adı "Gün Sonu Özeti" oldu (yazarkasa Z raporu sanılmasın); "resmi rapor" ifadesi kaldırıldı.
- **Teslim fişi düzeni:** uzun ilaç adı ve kullanım şekli kırpılmak yerine alt satıra geçer; termal fişin boyu içeriğe göre ayarlanır (uzun notlar kâğıdın dışında kalmıyordu); A4 fişte sütunlar üst üste binmez, 18'den fazla kalem artık atılmaz, yeni sayfaya geçer.
- **Gün sonu özeti:** hasta sayısı ve "dikkat gerektiren stoklar" (SKT'si geçen, yaklaşan, azalan) eklendi; uzun ilaç adı adet sütununun üstüne binmez; başlıklardaki kare (□) işaretleri gitti; bozuk tarih verilince hata yerine bugünün özeti çıkar.
- **Dashboard:** kart başlıklarının arkasındaki farklı renkli kutular düzeltildi; pencere ekrana göre boyutlanır ve kaydırılabilir, küçük ekranda "Kapat" düğmesi ve stok tablosu kesilmez.
- Geçmiş ya da stok dosyası elle bozulmuşsa (liste değil, eksik alan, metin olarak yazılmış adet) ekranlar çökmez; bozuk satırlar atlanır.

## [1.12.0]

- **Otomatik günlük yedek:** program her gün ilk açılışta verilerin yedeğini alır; son 7 günün yedeği veri klasöründeki `yedekler` altında saklanır.
- **Güvenli geri yükleme:** yedek önce doğrulanır (bozuk, yanlış biçimli ya da aşırı büyük dosya reddedilir), sonra mevcut verinin kopyası alınır, en son dosyalar değiştirilir. Önceden bozuk bir arşiv çalışan veriyi silebiliyor, zip olmayan dosyada hiçbir ileti çıkmıyordu.
- Yedek artık İlaç Rehberi'ne eklenen eczane notlarını ve ekran ayarlarını da içerir.
- **İlaç listesi içe aktarma:**
  - Türkçe Excel'in ürettiği noktalı virgülle ayrılmış ve Windows-1254 kodlu CSV dosyaları doğru okunur (önceden bütün satır tek sütun sanılıyordu).
  - "Adet" ya da "Adres" sütunu ilaç adı sanılmaz.
  - Boş ya da yanlış dosya mevcut listeyi silmez.
  - Mevcut ilaçların kullanım sayısı ve dosyada boş bırakılan bilgileri korunur; aynı ad iki kez alınmaz.
  - Excel'in sayı olarak tuttuğu barkodlar ("8699…0.0") düzeltilir.
- İlaç listesi dosyası bozuksa program varsayılan listeyle açılır.

## [1.11.1]

- **Basılan etikette uzun ilaç adı:** ad etiketin dışına taşıyor, tarih de adın üstüne basılıyordu. Artık ad en fazla iki satıra bölünür, tarih altına yazılır.
- **Kullanım amacı şeridi:** uzun yazı iki yandan kırpılıyordu; artık sığmayan kısım "…" ile kesilir. Uzun hasta adı da etiket dışına taşmaz.
- **Talimat alt banda taşmaz:** çok uzun talimat eczane adının yazdığı alt bandın üstüne binmez; sığana kadar küçülür.
- **Ambalaj iki kez yazılmaz:** "AUGMENTIN ... 14 TABLET 14 Tablet" yerine ad bir kez yazılır (önizleme, etiket ve çizelge).
- Önizlemede renkli şeritler artık tek satır yüksekliğinde.

## [1.11.0]

- **Yeni görünüm (varsayılan tema "Güneş"):**
  - Dört canlı tema: 🌼 Güneş (krem, sarı, kömür), 🌤️ Gökyüzü (mavi, siyah), 🍑 Mercan, 🪻 Lila. Eski temalar da duruyor.
  - Üst çubukta hap şeklinde bölüm menüsü (seçili bölüm koyu), büyük karşılama başlığı ve günün sayıları (bugün etiket, bugün hasta, kayıtlı ilaç).
  - Bütün düğmeler ve kartlar yuvarlak köşeli; etiket önizlemesi koyu vurgu kartında.
  - Pencere daralınca önizleme sütunu küçülür, form alanları tek sütuna iner; hiçbir alan kesilmez.
- **İlaç Rehberi (Ctrl+R):** program artık yalnızca etiket basmıyor.
  - **İlaç Bilgisi:** 31 sık kullanılan etken madde / ilaç grubu için kullanım, genel doz, nasıl alınır, yan etkiler, dikkat edilecekler, gebelik, etkileşimler, reçete türü ve rapor gerekliliği. Piyasa adıyla da bulunur. Her karta eczane notu eklenebilir.
  - **Rapor Kuralları:** 12 ilaç grubu için SUT genel özeti (kim rapor düzenler, hangi koşullar aranır, ilgili SUT maddesi).
  - **Reçete Türleri:** normal, yeşil, kırmızı, turuncu, mor ve izlemeye tabi ilaçlar.
  - **Majistral:** 12 yaygın formül; bileşim istenen miktara ölçeklenir, hazırlama adımları, saklama, önerilen son kullanma. "Etikete Aktar" ile etiket formu tek tıkla dolar.
  - **Hesaplar:** yüzde, seyreltme (C1×V1 = C2×V2), alligasyon ve kiloya göre çocuk dozu.
  - **Etkileşim:** yazılan ilaçlar arasında ilaç–ilaç, besin ve 65 yaş üstü uyarıları.
  - İlaç seçilince formun altında kısa not çıkar: etken madde, özel reçete türü, rapor maddesi.
  - Rehberdeki bilgiler genel özettir; ürünün KÜB/KT'si, Medula provizyonu ve güncel SUT esastır (ekranda da yazar).
- Kopyalanan talimatın Medula reçetesi sanılıp soru penceresi açması düzeltildi.

## [1.10.0]

- **Ana ekran yeniden düzenlendi:**
  - Pencere artık ekranı kaplayarak açılır; boyutu ve konumu hatırlanır (önceden 850x670 açılıyor, içerik kesiliyordu).
  - Üst çubuk sadeleşti: sık kullanılan beş düğme kaldı, diğer her şey **Dosya / Düzen / Görünüm / Araçlar / Yardım** menüsüne taşındı. Başlık ve eczane adı artık ekrandan taşmıyor.
  - Etiket boyutu, etiket dili, tema ve yazı boyutu tek bir ayar satırında.
  - Form kaydırılabilir; **Yazdır** düğmesi küçük ekranda da hep görünür.
  - Önizleme ve geçmiş sütunu sabit genişlikte (önceden daracık kalıyordu).
- **Yeni kolaylıklar:**
  - **Komut Ara (Ctrl+K):** bütün işlemler yazarak bulunup çalıştırılır.
  - **Sık kullanılan ilaçlar:** en çok etiketi basılan ilaçlar tek tıkla forma gelir.
  - **Hastanın önceki ilaçları (🕘):** hastanın eski etiketleri listelenir, çift tıkla forma yüklenir.
  - **Geçmişte arama:** "Son Yazdırılanlar" listesi hasta ya da ilaç adına göre süzülür.
  - **Günlük sayaç:** alt çubukta bugün basılan etiket ve hasta sayısı.
  - **Doz saati ekle (🕐):** talimata "Saat: 08:00 - 20:00" gibi saat bilgisi eklenir.
  - **Etikete sığma uyarısı:** talimat seçili etiket boyutuna sığmayacaksa kırmızı uyarı.
  - **Talimatı panoya kopyala.**
  - **Yarım kalan etiket kaybolmaz:** form 15 saniyede bir taslağa yazılır; program kapanır ya da elektrik kesilirse açılışta "Geri yükle" bandı çıkar.
  - **Temizlenen formu geri getir (Ctrl+Shift+Z).**
  - **Son etiketi tekrar yazdır (Ctrl+L).**
  - **Yazı boyutu (%90–%150)** ve **tam ekran (Alt+Enter).**
- **Python yoksa otomatik kurulum:** `baslat.bat`, bilgisayarda Python 3.11+ bulamazsa önce winget ile, olmazsa python.org'daki resmi kurucuyla kendisi kurar. İndirilen kurucunun SHA-256 özeti ve dijital imzası doğrulanmadan çalıştırılmaz; yönetici yetkisi gerekmez.
- Testler kullanıcının gerçek veri klasörüne (`~/.eczane_etiket`) artık dokunmuyor.

## [1.8.0]

- **30 Görsel/UX ve 30 Kodlama/Arka Uç Yeniliği (Büyük V2 Güncellemesi):**
  - **Çoklu Dil Reçete Motoru (`translator.py`):** Reçete talimatlarını yabancı hastalar ve sağlık turistleri için İngilizce 🇬🇧, Arapça 🇸🇾, Almanca 🇩🇪 ve Rusça 🇷🇺 klinik standartlarda anında tercüme etme.
  - **İleri Klinik Eczacılık & Güvenlik (`clinical.py`):**
    - 200+ ilaç çifti arasında majör etkileşim ve kanama/toksisite kontrolü.
    - Maksimum günlük doz aşımı uyarısı (Parasetamol >4000mg, İbuprofen >2400mg vb.).
    - Kilo (kg) bazlı pediatrik doz hesaplayıcı ve süspansiyon ölçek rehberi.
    - 65 yaş üzeri geriatrik Beers kriterleri risk filtresi.
    - Besin-ilaç etkileşim kuralları (Greyfurt, Süt, Alkol, Demir).
  - **Hasta Danışmanlık & WhatsApp / SMS Motoru (`counseling_msg.py`):** Hastanın cep telefonuna tek tıkla kopyalanıp gönderilebilen biçimlendirilmiş ilaç kullanım ve SGK bitiş tarihi bilgilendirme metinleri.
  - **Gün Sonu Finansal Z-Raporu (`z_report.py`):** Kapanışta basılabilen, ciro, satılan ilaçlar, personel payı ve ıslak imza alanlı profesyonel PDF Z-Raporu.
  - **SGK Katılım Payı & Finansal Hesaplayıcı (`pricing.py`):** Çalışan (%20), Emekli (%10), Raporlu (%0) ve Ücretli (%100) katılım payı, fiyat farkı ve KDV hesaplama motoru.
  - **Sistem Sağlık ve Kendi Kendini Teşhis Modülü (`diagnostics.py`):** Python, Tkinter, DejaVu fontları, JSON yazma izinleri, ReportLab ve yazıcı durumunu anlık denetleyen teşhis paneli.
  - **Yeni OLED & Gece Temaları (`theme.py`):** `ocean` (🌊 Okyanus Mavisi) ve `cosmic` (🌌 Kozmik Gece Neon) tema paletleri.
  - **106 Kapsamlı Otomatik Test:** `tests/test_v2_features.py` dahil tüm testler %100 yeşil.

## [1.7.0]

- **Klinik Güvenlik & Mükerrer Doz Koruması (Drug Safety Guard):**
  - Seçilen ilaç ile reçetedeki diğer ilaçlar arasında dinamik klinik çapraz kontroller eklendi:
    - **Mükerrer Parasetamol:** Aynı reçetede birden fazla parasetamol içeren ilaç (ör. Parol + A-Ferin) girildiğinde 4000 mg toksisite sınırı uyarısı.
    - **Çift NSAİİ:** İki farklı NSAİİ ağrı kesici (ör. Majezik + Apranax) girildiğinde mide kanaması ve böbrek yükü uyarısı.
    - **Kan Sulandırıcı + NSAİİ:** Coraspin/Plavix gibi antiagreganlar ile NSAİİ'lerin birlikte kullanımında ciddi gastrointestinal kanama riski uyarısı.
    - **Çift Antibiyotik:** Birden fazla sistemik antibiyotik kullanım uyarısı.
    - **Çift Mide Koruyucu:** Birden fazla PPI / antasit kullanım uyarısı.
    - **Çift Antihistaminik:** Birden fazla alerji ilacında aşırı sedasyon uyarısı.
  - Arayüzde formun hemen üstünde anlık beliren renkli klinik uyarı bilgi bandı.
- **Hasta İlaç Kullanım Çizelgesi (A4 PDF):**
  - Hastaya verilmek üzere tek tıkla profesyonel A4 ebadında **"Hasta İlaç Kullanım Çizelgesi"** çıktısı alma desteği eklendi (`📄 Hasta Çizelgesi (A4)`).
  - İlaç adı, kutu ambalajı, 4 sütunlu (Sabah | Öğle | Akşam | Gece) görsel doz matrisi, kullanım şekli & yemek zamanı, tanı/endikasyon, SGK tekrar alım tarihi ve hasta uyarı maddeleri tek bir şık dokümanda toplanır.
- **2D DataMatrix (GS1 İTS Karekod) Akıllı Parti/Lot ve SKT Ayrıştırma:**
  - Optik barkod okuyucudan gelen 2D karekoddan GTIN, Seri No (SN), Son Kullanma Tarihi (GG.AA.YYYY) ve Parti No (Lot No) otomatik ayıklanır.
  - Formdaki yeni "Parti No" ve "SKT" alanlarına doldurulur ve etiket üzerine basılır.
- **Hasta Geçmişi & Otomatik Tamamlama (Autocomplete):**
  - Hasta adı alanına yazıldığında geçmişteki son 50 hasta listelenir; hasta seçildiğinde geçmiş ilaç geçmişiyle bağlantı kurulabilir.
- **POS Kasa Sesli Geri Bildirim Sistemi:**
  - Karekod/barkod okutulduğunda, etiket yazdırıldığında veya PDF kaydedildiğinde POS "bip" onay sesi; klinik güvenlik uyarılarında ise sesli ikaz verilir.
- **Zenginleştirilmiş Türkiye İlaç Kütüphanesi:**
  - 32 yeni popüler ilaç tohum verisine eklenerek toplam ilaç sayısı 67'ye ulaştı (kardiyovasküler, diyabet, antibiyotik, dermatoloji, solunum ve analjezikler).
- **88 Kapsamlı Otomatik Test:**
  - `tests/test_safety.py` ve `tests/test_patient_schedule.py` test paketleri eklenerek test sayısı 88'e çıkarıldı (%100 yeşil).

## [1.6.0]

- **Kalıcı Tema ve Yazıcı Tercihleri:** Arayüz teması (Gündüz, Gece Nöbeti, Eczane Yeşili) ve seçilen yazıcı eczane profiline kaydedilir; uygulama yeniden açıldığında otomatik yüklenir.
- **Akıllı İlaç Ambalajı Çıkarma:** İlaç adı seçildiğinde (`AUGMENTIN 14 TABLET`, `PAROL 20 TABLET` vb.) ambalaj miktarı derişimlerden (`/5ml`) bağımsız olarak doğru ayıklanır ve forma doldurulur.
- **Anında Otomatik SGK Bitiş Hesabı:** İlaç veya dozaj seçildiği anda SGK tekrar reçete yazdırabilme tarihi hesaplanır; tanımsız `_auto_calc_refill_date` hatası giderildi.
- **Genişletilmiş Tıbbi Uyarı Çipleri (8 Seçenek, 2 Satır):** `🧊 Buzdolabında Saklayınız (2-8°C)` (Soğuk Zincir) ve `⏱️ Açıldıktan Sonra 15 Gün` (Kullanım Ömrü) çipleri eklendi.
- **Toplu Reçete Ayrıştırmasında Tam Destek:** Hızlı yapıştır ile Medula'dan aktarılan reçetelerde ambalaj adedi, dozaj çizelgesi ve SGK kutu bitiş tarihi otomatik üretilir.
- **Geçmiş & CSV Raporlama:** Geçmiş tablosuna ve CSV dışa aktarıma "SGK Bitiş" sütunu eklendi; geçmişten tekrar yazdırmada hedef yazıcı seçimi entegre edildi.
- **Admin Paneli Profil Ayarları:** Eczane profili düzenleme formuna tema ve sistem yazıcısı seçicileri eklendi.
- **GitHub Topluluk & CI/CD Dağıtımı:** Çoklu platform CI testleri (`.github/workflows/test.yml`), Windows bağımsız `.exe` derleme ve release iş akışı (`.github/workflows/release.yml`), `pyproject.toml`, `baslat.bat`, `CONTRIBUTING.md` ve `SECURITY.md` eklendi.
- **Arayüz ve Dokümantasyon:** v1.6.0 yüksek çözünürlüklü ekran görüntüsü ve kapsamlı README mimari kılavuzu yenilendi.

## [1.5.0]

- **3 Temalı Dinamik Tasarım Motoru:** ☀️ Gündüz (Ferah Medikal), 🌙 Gece Nöbeti (Dark Mode), 🌿 Eczane Yeşili (Geleneksel Medikal) ve üst barda anlık tema değiştirici
- **Pediatrik Mod (Çocuk Şurup & Damla Asistanı):** Çocuk tedavileri için tek tıkla 5ml / 2.5ml ölçek ve damla doz kalıpları
- **Etiket Üzerinde Görsel Doz Çizelgesi:** Yaşlı ve yabancı hastalar için etiket üzerine 4 sütunlu `SABAH | ÖĞLE | AKŞAM | GECE` görsel matrisi basımı
- **SGK Kutu Bitiş & Tekrar Alım Asistanı:** Ambalaj miktarı ve günlük doza göre kutu bitiş tarihini otomatik hesaplama ve etikete yazdırma
- **Besin & İlaç Etkileşim Asistanı:** Süt ürünleri, greyfurt, çay/kahve ve alkol uyarılarını tek tıkla prospektüs notuna ekleme
- **Doğrudan Sistem Yazıcısı Seçimi:** Varsayılan OS yazıcısını değiştirmeden doğrudan termal etiket yazıcısına çıktı gönderme

## [1.4.0]

- **Modern Slate & Medical Blue Tasarım:** Segoe UI tipografisi, şık koyu lacivert başlık ve canlı önizleme etiketi kartı
- **Doz Zamanı & Açlık/Tokluk Asistanı Matrisi:** ☀️ Sabah, 🌤️ Öğle, 🌙 Akşam, 🛌 Gece ve 🍽️ Tok, 🥣 Aç, 🥪 Ara çipleri + 1x1, 2x1, 3x1, 4x1 doz çarpanları
- **Özel Eczane Uyarı Çipleri:** Çalkalayınız, Uyku Yapabilir, Sütle Almayınız, Bol Su İle, Kutuyu Bitiriniz, Işıktan Koruyunuz etiketleri ve PDF güvenlik bandı
- **Majistral (Yapma İlaç) Modu:** Eczane yapımı ilaçlar için tek tıkla 30 gün SKT, saklama koşulları ve haricen kullanım talimatları
- **1D Barkod (Code128) Basımı:** Termal ve A4 etiketlerin altına taranabilir barkod basma desteği
- **Hızlı Şablon Değiştirici:** Üst başlıktan 50x30, 60x40, 80x50 mm etiket boyutlarını doğrudan seçebilme
- **Test Baskısı & Tekrar Yazdır:** Tek tıkla yazıcı kalibrasyon testi ve geçmişten tek tuşla tekrar yazdırma

## [1.3.0]

- Admin Panelinde silme onayı: ilaç, stok kaydı, personel ve talimat şablonu
  silmeden önce artık onay isteniyor (önceden yalnızca profil silmede vardı)
- Geçmiş & Raporlar sekmesine tarih aralığı filtresi (Başlangıç/Bitiş) ve
  filtreli CSV dışa aktarım eklendi
- Tedavi bitiş tarihi "GG.AA.YYYY" formatında değilse yazdırma/kaydetmeden
  önce uyarı gösteriliyor
- Forma "Ambalaj Bilgisi (opsiyonel)" alanı eklendi (etiket başlığında ilaç
  adının yanına eklenir; `LabelEntry.package_info` daha önce vardı ama
  formda kullanılmıyordu)
- İlaç örnek listesine 7 yeni, iyi bilinen ürün eklendi (28 → 35)

## [1.2.0]

- İlk çalıştırmada kısa bir kurulum penceresiyle eczane adı/telefonu sorma
- Uygulama ikonu (pencere başlığı + Windows .exe ikonu)
- "Hakkında" penceresi (sürüm numarası, lisans, kaynak kod bağlantısı)

## [1.1.0]

- **Hızlı Yapıştır**: Reçete metnini yapıştırıp ilaçları otomatik ayrıştırarak
  toplu etiket listesine aktarma (Medula bağlantısı değildir, tamamen yerel
  metin ayrıştırmadır)
- İstatistik/özet panosu (Admin Paneli → İstatistikler): en çok basılan
  ilaçlar, en aktif personel, son 7 günün etiket sayısı
- Stokta düşük miktar uyarısı: ürün başına opsiyonel minimum stok eşiği
- İsteğe bağlı QR kod (yalnızca A4 sayfa şablonunda): ilaç bilgilerini
  içeren, tamamen çevrimdışı okunan küçük bir kod

## [1.0.0]

- İlk MVP: Hızlı Etiket ekranı, forma göre değişen talimat butonları, tekli/
  toplu etiket modu, Admin Paneli (profiller, ilaç listesi, talimat
  şablonları, personel, geçmiş/raporlar, stok/SKT takibi, yedekleme),
  barkod okuyucu desteği, Türkçe karakter desteği (gömülü DejaVu Sans),
  Windows .exe paketleme (PyInstaller)
