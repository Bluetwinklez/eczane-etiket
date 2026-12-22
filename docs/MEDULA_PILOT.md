# Medula yerel aktarımı ve banko pilotu

## Bankoda kurulum

1. Web kasasında kendi eczacı veya yönetici hesabınızla **Reçete Oku → Medula’dan gelen reçeteler → Bu kullanıcı için 8 saatlik bağlantı oluştur** seçeneğini açın. Aynı bilgisayarda localhost, ağdaki sunucu için HTTPS kullanın. Genel demo bu özelliği kapatır.
2. Masaüstü Medula ayarlarında **Tampermonkey Kodu** seçeneğine bu bağlantıyı yapıştırın. Üretilen betik kişiye ve kuruluma özeldir. Sadece o kişinin Medula tarayıcısına kurun. Yeni eşleştirme eskisini iptal eder. Eşleştirme, sunucu yeniden başlatılsa da 8 saat dolana kadar geçerlidir. Tampermonkey Kodu alanını boş bırakırsanız sadece masaüstüne aktarım yapılır.
3. SGK’nın yönlendirdiği HTTPS Medula Eczane girişini kullanın. [Resmî giriş](https://medeczane.sgk.gov.tr/eczane/login.jsp)

   Medula reçete sayfasında **Etiket Yazdır** düğmesine basın. Tarayıcı masaüstü ve web sonuçlarını ayrı gösterir. Yerel ağ izni tarayıcıya göre değişir. Web kasasında **Gelenleri yenile** düğmesiyle kaydı açın. Kutu kullanıcıya ve şubeye özeldir. Metin yalnız bellekte, bir saat tutulur; sunucu yeniden başlatılırsa silinir. İşiniz bittiğinde listeden kaldırabilirsiniz.
4. Tanı ve satırları karşılaştırın. Sarı satırda doğru ürünü seçip işaretleyin. Adet ve kullanım metni düzenlenebilir. Eşleşmeyen satırları satış öncesi ayrıca çözün.
5. Kasaya geçmeden önce yerel SUT listesinin kaynağı ve yükleme tarihini okuyun. Eksik kaynak veya eksik tanı, hasta için onay anlamına gelmez. EK-4/E ve F metinlerindeki koşulları eczacı değerlendirir. Tarih takibi eklenmeden önce yüklenen kaynakların kendi yükleme tarihi bilinmeyebilir.
6. Satışı tamamlayın. Satış sonucunda **Kullanım etiketi** ile önizlemeyi açın. Web baskısı A4 veya 50 × 30 mm termal çıktı sunar. **Masaüstüne kopyala** seçili satırları ad, düzenlenmiş talimat ve kopya sayısıyla yerel panoya aktarır. Masaüstünde Ctrl+M ile toplu önizlemeyi açın. Pano kişisel veri içerebilir. Baskıdan önce kullanım metnini doğrulayın. Yeniden baskı mevcut satış üzerinden yürür.

Fatura, kesinti ve ödeme sayfalarının aktarımı için [SGK Alacakları anlatımına](MEDULA-ODEME.md) bakın. Gerçek hesapta ilk deneme için [deneme listesini](MEDULA-DENEME.md) izleyin.

## Ölçüm

Sentetik tek satırlı reçeteyle yerel Chromium provası yapıldı. Geçici web kutusuna aktarım, kullanıcı arayüzünde kaydı açma, ürün seçimi, yerel kontrol penceresi, kasaya adet/kullanım/reçete no aktarımı ve satış başarılı oldu. İki baskı isteği sonrasında veritabanında tek satış vardı. Yazdırma çağrısı deneyde yakalandı. Kâğıt ve donanım sonucu gerçek bankoda ölçülür.

Saha provasında aynı örnekleri elle ve aktarım kullanarak tamamlayın. Her deneme için başlangıçtan etiket önizlemesine kadar geçen saniyeyi, elle yeniden girilen ürün sayısını, düzeltilen eşleşmeleri, gönderim tekrarını ve son satış sayısını kaydedin. Hasta adı veya reçete metni ölçüm tablosuna girmesin. Gerçek cihazda birden çok ürünü, hesap değişimini, bağlantı kesintisini, kaynak eksikliğini ve yazıcının devre dışı olmasını ayrıca deneyin.

## Resmî servis aşaması

SGK’nın Medula Eczane portalında reçete/karekod kılavuzu, EczaneStokWebServisleri.pdf ve yetkili birimlerin iletişim bilgileri yayımlanıyor. Stok servisi belgesi üçüncü taraf yazılımın reçete sorgu ve provizyon yetkisini doğrulamıyor. [SGK Medula Eczane portalı](https://e.sgk.gov.tr/Uygulamalar/Detay/Medula-Eczane-Uygulamasi-2022-10-31-10-10-16)

SGK'nın yayımladığı sağlık tesisi reçete ve rapor servis belgesi sağlık tesisi işlemlerini tanımlar. Eczam'ın eczane adına reçete sorgulama veya provizyon yapma izni bu belgeden çıkarılamaz. [SGK servis belgesi](https://sgkt.sgk.gov.tr/doktor/SaglikTesisiReceteVeRaporWebServisleri.pdf)

SGK'dan veya yönlendirdiği kuruluştan eczane yazılımı için güncel işlem listesi, başvuru koşulları, test kimliği, test ortamı ve onay süreci yazılı olarak alınmalı. İlk hedef salt okunur sorgunun sentetik reçete ile doğru satışa bağlanmasıdır. Yetkisiz erişim, zaman aşımı, ret ve tekrarlanan isteği test ortamında kaydedin. Sonraki teslimler provizyon ve fatura/dönem kapanışıdır. Resmî cevap, işlem kimliği ve durumunu yerel SUT değerlendirmesinden ayrı tutun. Zaman aşımı sonrası servisin kayıt durumunu doğrulamadan yeniden gönderim yapmayın. Yetki alınırsa sunucuya özgü gizli bilgi deposu, yedek dışında tutulan şifreleme anahtarı ve kimlik bilgilerini içermeyen işlem günlüğü kullanılmalı.
