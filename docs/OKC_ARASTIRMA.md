# Eczam YN ÖKC entegrasyonu

5 Aralık 2026

## Uygulanacak kurallar

GİB, perakende satış uygulamalarının tutar ve KDV bilgisini etkileyen bir harici sistem olarak YN ÖKC ile GMP-3 kapsamında eşleştirilmesini öngörür. İncelenen GİB kılavuzu GMP-3 sürüm 5.0, özellikle §3.1 ve §5.3.1’dir. Satışı YN ÖKC’de başlatmak esastır. Fişte yer alan mali veriyi ve KDV hesabını cihaz yönetir. [VUK Genel Tebliği 483](https://ynokc.gib.gov.tr/UploadedFiles/Files/483_SIRA_NOLU_VERGI_USUL_KANUNU_GENEL_TEBLIGI_guncel_27092024.pdf) · [GİB GMP-3 sürüm 5.0](https://ynokc.gib.gov.tr/UploadedFiles/Files/GMP3_v5_0_02082018.pdf#page=83)

ÖKC üreticisi, cihaz ve yazılım eşleştirmesinden sorumludur. Üretici, harici yazılımı cihazın ayrılmaz mali bileşeni sayarsa bütüncül onay yoluna gidilir. Bu durumda üretici GİB’e başvurur ve GİB uygun gördüğü başvuruyu TÜBİTAK’a iletir. Cihazın ayrılmaz parçası sayılmayan bileşen için eşleştirme üreticinin sorumluluğunda yapılır. Model ve kurulum yöntemi için üreticiden yazılı teyit alınır. [GİB GMP-3 sürüm 5.0, §5.3.1](https://ynokc.gib.gov.tr/UploadedFiles/Files/GMP3_v5_0_02082018.pdf#page=84)

Eczanenin cihaz yükümlülüğü ve belge akışı, kullanım biçimi ve geçerli muafiyetlere göre mali müşavirle belirlenir. Harici EFT-POS için cihaz tipine göre Tebliğ 483 madde 8’de ayrı şartlar vardır. YN ÖKC üzerinden e-belge düzenleme de ayrı düzenleme ve sağlayıcı kapsamına girer. [GİB YN ÖKC Sık Sorulan Sorular](https://ynokc.gib.gov.tr/Home/SSS) · [VUK Genel Tebliği 483, madde 8](https://ynokc.gib.gov.tr/UploadedFiles/Files/483_SIRA_NOLU_VERGI_USUL_KANUNU_GENEL_TEBLIGI_guncel_27092024.pdf) · [GİB elektronik belge tebliği](https://www.gib.gov.tr/mevzuat/kanun/434/teblig/11870)

## Eczam’da değerlendirilecek bağlantılar

| Yöntem | Gerekli doğrulama |
|---|---|
| Tezgâhta üreticinin onayladığı yerel SDK veya servis | Cihaz modeli, üretici yazılımının sürümü, desteklenen işletim sistemi, sürücü ve fiziksel bağlantı. Windows tezgâhında üretici servisinin yerel arabirimi varsa Eczam sunucusu bu servise bağlanabilir. |
| Üreticinin desteklediği yerel ağ arabirimi | Cihazın ve sürümün ağdan satış protokolünü desteklemesi, servis eşleştirmesi, şube ve terminal kimliğinin doğrulanması. Tarayıcı istekleri Eczam sunucusuna gider. |
| Cihaz üzerinde üretici tarafından dağıtılan uygulama | Üreticinin SDK ve dağıtım şartları, eşleştirme ve gerekiyorsa bütüncül onay. Mevcut Eczam web paneli, üreticiyle mutabık kalınan arabirimi kullanabilir. |

Model seçimi GİB’in onay listesinden başlar. ÖKC onayına ek olarak üreticiden Eczam’a uygulanacak harici satış arabiriminin kapsamı ve test ortamı öğrenilir. [GİB onaylı cihaz listesi](https://ynokc.gib.gov.tr/Home/OnayAlanFirmalar/1003) · [GİB teknik kılavuz ve protokoller](https://ynokc.gib.gov.tr/Home/PdfListeleme?Id=2003)

## Maliyet ve teklif kalemleri

Üreticinin açık X30 TR ürün sayfasında tek çekim bedeli 9.999 TL görünüyordu. Bu bir cihaz fiyatı örneğidir. Eczam entegrasyonu, kurulum ve işyeri sözleşmesi fiyatları model ve şube adedi belli olduktan sonra yazılı teklifle doğrulanır. [Arçelik X30 TR ürün sayfası](https://www.arcelik.com.tr/yazar-kasa-pos/beko-x30tr-android-yazarkasa-pos-odeme-sistemleri)

| Kalem | Teklifte sorulacak kapsam |
|---|---|
| Donanım | Cihaz, test terminali, aksesuar, garanti ve yedek terminal. Mevcut cihazın tam modeli ve sürümü. |
| Üretici ve servis | SDK/lisans, eşleştirme, yerinde kurulum, yazılım güncellemesi ve yeniden eşleştirme. |
| Mali ve ödeme hizmeti | TSM servis bedeli, işyeri üyelik bedeli, banka komisyonu, ödeme sözleşmesi. |
| Geliştirme ve kabul | Üretici test ortamı erişimi, test belgesi, pilot şube, hata ve mutabakat testleri, destek süresi. |

## Adaptör sözleşmesi

`web/server/okc` Eczam içindeki sözleşmeyi ve bellekte çalışan test adaptörünü içerir. Üretici SDK’sı, donanım haberleşmesi ve kasa entegrasyonu gelecek uygulamanın kapsamındadır. Varsayılan adaptör kapalıdır ve test adaptörü kasa ekranına bağlanmaz.

- `satisGonder(istek)` işlem kimliğini, terminali, ürün satırlarını ve kuruş cinsinden tutarları alır. Bir işlem kimliği aynı terminalde aynı içerikle yeniden gönderildiğinde test adaptörü önceki sonucu döndürür.
- `durumSorgula(terminal, islemId)` işlem sonucunu sorgular. Bağlantı kesilirse önce durum sorgulanır. Gerçek entegrasyonda belirsiz sonuç, üreticiyle mutabakat yapılıncaya kadar beklemede kalmalıdır.
- Test fiş numarası `TEST-` ile başlar. Gerçek ödeme, mali fiş ve kart verisi SDK’nın onaylı cihaz akışına bağlıdır. Adaptör sözleşmesinde kimlik numarası, reçete içeriği, kart numarası veya PIN alanı bulunmaz.

## Pilot kabulü

Üretici marka, model ve yazılım sürümünü, test terminalini, onay ve kurulum yolunu belirledikten sonra bir şube ve bir terminalle başlanır. Ürün tutarı ve KDV eşleşmesi, nakit ve kart, iptal/iade, bağlantı kesintisi, zaman aşımı, yeniden sorgu ve Z raporu mutabakatı üreticiyle doğrulanır. Cihaz fiş numarası, terminal ve işlem kimliği Eczam satışına bağlanır. Aynı işlem için ikinci tahsilat veya ikinci fiş oluşmadığı gösterilir. Üretim cihazı, banka veya GİB ile işlem yapılmadan önce bu doğrulama tamamlanır.

## İşlem takibi taslağı

Eczam, satışa bağlı tek bir işlem anahtarı üretir ve cihaz çağrısından önce saklar. Yanıt kaybolursa ikinci tahsilat göndermez. Aynı anahtarla terminalin sonucu sorgulanır. Fiş numarasının satışa işlenmesi için yanıttaki terminal, işlem anahtarı ve tutarın kayıtla eşleşmesi gerekir. Deneme işlemi satışa fiş numarası yazmaz.

Üretim adaptörü listesi boş başlar. Bir cihazın açılması için eczanedeki tam model, üreticinin yazılı entegrasyon koşulları ve cihaz üzerinde kabul testi gerekir. Üreticinin onayladığı işlem sırası ve mali veri kaynağı kesinleşmeden taslak yollar banko arayüzüne bağlanmaz.
