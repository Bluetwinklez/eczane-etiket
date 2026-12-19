# Karekodla Raf Sayımı — Eczacı Kullanım Kılavuzu

Bu kılavuz, Eczam iOS uygulaması ve mobil tarayıcı üzerinden karekodla raf sayımının günlük eczane işleyişinde nasıl kullanılacağını, çoklu cihazla ortak sayımı, stok onayını ve sorun çıkması halinde güvenli geri dönüş adımlarını anlatır.

---

## 1. Genel Bakış: Nasıl Çalışır?

- **Raf bitirmek stoğu değiştirmez.** Telefonla yapılan her okuma önce telefonda güvenle saklanır, ardından eczane bilgisayarındaki sunucuya paketler halinde iletilir.
- **Stok yalnız eczacı/yönetici onayıyla güncellenir.** Tüm raflar teslim edilip farklar incelenmeden canlı stok değişmez.
- **Kör sayım korunur.** Çalışanlar (kasiyer/teknisyen) sayım sırasında beklenen stok miktarını veya fark tutarını göremez; yalnızca kendi okuttukları kutuları görür.
- **İnternet kesilse de sayım durmaz.** Okutulan kutular telefonda kalıcı olarak saklanır, bağlantı gelince aynı işlem kimlikleriyle sunucuya aktarılır; çift kayıt oluşmaz.

---

## 2. Adım Adım Raf Sayımı

### Adım 1: Sayımı Başlatma (Bilgisayarda veya Telefonda — Yalnız Eczacı/Yönetici)
1. Eczacı veya yönetici hesabıyla bilgisayarda **Stok Sayımı** ekranından ya da telefonda **Karekod → Yeni sayım başlat** düğmesiyle yeni bir karekod sayımı açın.
2. İsterseniz sayılacak rafları önceden tanımlayıp çalışanlara atayabilirsiniz.
3. Çalışanlar kendi telefonlarında **Karekod** sekmesine girerek açık sayıma katılırlar.

### Adım 2: Karekod Menüsü (Alt Menüde 4. Sekme)
- Alt menüdeki **Karekod** sekmesine dokunduğunuzda menü açılır; **kamera kendiliğinden başlamaz** (pil ve odak koruması).
- **Üstteki kırmızı kart:** Yarım kalan bir rafınız varsa adını, onaylı ve bekleyen kutu sayısını gösterir. **Taramaya devam et** ile kaldığınız yerden tek dokunuşla açılır.
- **Yeni raf:** Raf adını yazarak veya raftaki **akıllı raf etiketini** okutarak yeni bölüm açar.
- **Raf özeti:** Seçili rafın onaylı, bekleyen, tekrar ve kontrol kayıtlarını gösterir.
- **Ürün sorgula / Notlar'a aktar:** Raf sayacını ve aktif sayımı **etkilemez**; yalnızca ürün bilgisi bakmak veya not paylaşmak içindir.
- **Raflarım:** Açık, yarım kalan ve tamamlanan tüm raflarınızı son kaydetme zamanıyla birlikte listeler.
- **Ayarlar:** Ses, titreşim, kamera hızı ve kapatılabilir ek özellikleri yönetir.

### Adım 3: Akıllı Raf Etiketiyle Hızlı Raf Seçimi (İsteğe Bağlı)
1. Bilgisayarda **Etiketler → Raf Etiketleri** bölümünden raf adlarını girip A4 PDF olarak yazdırabilirsiniz.
2. Telefonda **Karekod → Yeni raf** ekranında etiketteki karekodu okuttuğunuzda ilgili raf bölümü yazım hatası olmadan otomatik açılır.
3. Aynı raf başka bir telefonda zaten açıksa Eczam sizi uyarır; yanlışlıkla aynı rafı iki kişi saymaz.

### Adım 4: Tam Ekran Çoklu Tarama
1. Telefonu raf boyunca yavaşça kaydırın. Bir karede birden fazla GS1 DataMatrix karekodu varsa Eczam her birini ayrı ayrı okur.
2. Ekrandaki işaretlerin anlamları hem **renk**, hem **simge**, hem de **metin** ile gösterilir:
   - **Yeşil tik (Onaylı):** Sunucu kutuyu kabul etti ve sayıma ekledi.
   - **Sarı saat (Bekleyen):** Telefonda güvenle kaydedildi, sunucu yanıtı bekleniyor.
   - **Mor ok (Tekrar):** Bu kutu bu sayımda (aynı veya başka telefonda) daha önce okutulmuş; adet artmaz.
   - **Kırmızı ünlem (Kontrol):** Ürün katalogda yok, kapsam dışı veya karekod/SKT bilgisi bozuk; sayıma eklenmez, incelemeye alınır.
   - **İşaretsiz kutu:** Henüz okunmamıştır; "sayıldı" varsaymayın.
3. **Alt kontroller (tek elle kullanım):**
   - **Son kutu kartı:** Ürün adı, parti, SKT ve bu raftaki onaylı adedi gösterir; dokununca ayrıntı açılır.
   - **Duraklat / Devam et:** Okumayı geçici durdurur.
   - **Dokunarak odakla ve Fener:** Loş raflarda üstteki fener düğmesini açın; ekrandan çıkınca veya telefon kilitlenince kamera ve fener otomatik kapanır.
   - **Elle giriş:** Karekodu okunamayan kutular için barkod yazılabilir. Serisiz düz barkodlarda Eczam sizden **adet onayı** ister.
   - **Geri al:** Yanlışlıkla okutulan kutuyu **gerekçe** belirterek geri alabilirsiniz; onaylanmış kayıtlarda işlem geçmişi saklanır.

> [!NOTE]
> **SKT uyarısı ve sayım ayrıdır:** Yakın veya geçmiş SKT'li bir kutu fiziksel sayımda **bir kez** sayılır; ayrıca SKT uyarı listesinde gösterilir. Aynı kutuyu iki kez okutmayın.

> [!WARNING]
> **Depolama dolu veya yazma hatası uyarısı:** Telefonun yerel depolaması yazamazsa Eczam okumayı otomatik durdurur ve "Tekrar dene" seçeneği sunar. Kalıcı kayıt oluşmadan hiçbir kutu "güvenle kaydedildi" sayılmaz.

### Adım 5: Raf Özeti ve Kapanış Kontrolü
1. Tarama bittiğinde **Liste** veya **Raf özeti** ekranını açın.
2. Üstteki dört sayaç kartına (**Onaylı**, **Bekleyen**, **Tekrar**, **Kontrol**) dokunarak listeyi süzebilir, ürün adı/parti/barkod/seri ile arama yapabilirsiniz.
3. Aynı ürünün farklı **parti** veya **SKT** bilgisine sahip kutuları her zaman ayrı satırlarda görünür; satıra dokunarak seri ayrıntılarını görebilirsiniz.
4. **Bekleyen kutu varsa:** **Şimdi gönder** düğmesine dokunup bekleyen sayısının `0` olmasını bekleyin.
5. **Kontrol gereken kutu varsa:** **Yeniden okut** ile tekrar deneyin; fiziksel olarak okunamıyorsa gerekçe yazarak yetkili incelemesine bırakın.
6. **Rafı bitir:** Kapanış kontrolü penceresi kalan bekleyenleri, tekrarları ve incelenecek kodları gösterir. Tüm bekleyenler sunucuya ulaşmadan raf kapanmaz. **Rafı bitir** onayıyla raf teslim edilir (**canlı stok hâlâ değişmez**).

### Adım 6: Çok Telefonlu Ortak Sayım ve Bilgisayardan Canlı Takip
- Birden fazla telefon aynı sayıma katılıp farklı rafları eşzamanlı sayabilir.
- Bilgisayarda **Stok Sayımı** ekranından hangi telefonun hangi rafta olduğu, bekleyen kayıt sayısı ve son gönderim zamanı canlı izlenir.
- Bir telefon kaybolur, bozulur veya yarım kalırsa **yalnız yetkili (eczacı/yönetici)** gerekçe yazarak o rafı iptal edebilir ve başka birine yeniden atayabilir.

### Adım 7: Fark Analizi, İkinci Sayım ve Stok Onayı (Yalnız Eczacı/Yönetici)
1. Atanmış tüm raflar kapanmadan, açık/duraklatılmış raf veya çözülmemiş kontrol kaydı varken sunucu **Sayımı tamamla** işlemini gerekçeli olarak durdurur.
2. **SKT Raporu:** Yaklaşan veya geçmiş SKT'li kutular raf ve parti bazında listelenir.
3. **Fark Analizi ve İkinci Sayım:** Yalnızca fark çıkan ürünler için tüm rafı baştan saymadan **ikinci sayım** başlatılabilir.
4. **Sayım sırasında satış veya mal kabul olduysa:** Eczam net stok hareketini hesaba katar; zamanı belirsiz kalan ürünleri otomatik olarak **yeniden sayım** için işaretler.
5. **Sayılmayan ürünler sıfırlanmaz.** Farkları inceleyip onayladığınızda stok güncellemesi tek veritabanı işleminde ve yalnız bir kez uygulanır; tüm düzeltmeler değiştirilemez işlem geçmişine kaydedilir.

---

## 3. İsteğe Bağlı Ek Özellikleri Açıp Kapatma

Telefonda **Karekod → Ayarlar** ekranından aşağıdaki yardımcı özelliklerin her biri bağımsız olarak açılıp kapatılabilir (kapatılan özellik mevcut sayımı veya taslakları etkilemez):

- Raf tarama geçmişi ve son okutulan 10 kutu
- Yanlış raf uyarısı ve raf bazlı eksik ürün listesi
- Raf bazlı SKT raporu
- Kalan raf sayısı, tamamlanan raf yüzdesi, tahmini kalan süre ve çalışan bazlı ilerleme
- Günlük sayım raporu, Excel ve PDF çıktıları
- Yarım kalan sayımı kurtarma ve otomatik ek taslak kaydı
- Uyarlanır kamera analizi, ses/titreşim özelleştirme, sol elle kullanım, yüksek kontrastlı kamera
- Bağlantı ve cihaz sağlığı göstergesi
- Okunamayan kutular için manuel kontrol listesi
- Sayım öncesi/sonrası stok görünümü ve hızlı yeniden sayım

---

## 4. Çıkış Yapma ve Hesap Değiştirme

- Telefonda bekleyen (henüz sunucuya ulaşmamış) okumalarınız varken çıkış yapmak isterseniz Eczam bunu sessizce silmez; önce **gönderip çıkma** veya taslağı kendi hesabınızda bırakma seçeneği sunar.
- Bir çalışanın taslağı veya kuyruğu **asla başka bir kullanıcıya** veya başka bir şubeye gösterilmez ve gönderilmez.

---

## 5. Geri Dönüş Adımları (Sorun Çıkarsa Eski Ekrana Dönme)

Yeni Karekod menüsü veya ek özelliklerle ilgili beklenmeyen bir durum yaşarsanız, **hiçbir taslak veya bekleyen okuma kaybolmadan** anında geri dönebilirsiniz:

### A. Yeni Karekod Menüsünü Kapatma (Telefonda — Anında)
1. Telefonda **Profil** ekranını açın.
2. **Karekod menüsü** anahtarını **kapalı** konuma getirin.
   - *(Teknik karşılığı: tarayıcıda `localStorage` içindeki `eczam:karekod-menu` değeri `false` olur ve sayfa yenilenir.)*
3. Alt menüdeki sekme yeniden eski **Tara** ekranı olarak açılır.
4. **Taslaklar ve gönderim sırası korunur:** Yeni ekranda başlattığınız raflar, bekleyen okumalar ve gönderim kuyruğu silinmez; eski tarama ve raf sayımı ekranlarından kaldığınız yerden gönderilmeye devam eder.
5. Eski adresler (`#/tara`, `#/karekod`) her iki durumda da çalışmaya devam eder.

### B. Yalnızca Belirli Bir Ek Özelliği Kapatma (Telefonda)
1. **Karekod → Ayarlar** ekranını açın.
2. Sorun çıkaran ek özelliğin anahtarını kapatın (ör. *Uyarlanır kamera analizi*, *Yüksek kontrastlı kamera* veya *Sol elle kullanım*).
3. Değişiklik anında kaydedilir; açık raf taslağınız etkilenmez.

### C. Akıllı Raf Etiketlerini Sunucuda Kapatma (İsteğe Bağlı — Yetkili)
1. Eczam sunucusunun başlatma ortamında `ECZANEM_RAF_ETIKETI=0` ortam değişkenini tanımlayıp sunucuyu yeniden başlatın.
2. Raf etiketi uç noktaları güvenli biçimde devre dışı kalır; raflar ad yazarak normal şekilde açılmaya ve sayılmaya devam eder. Mevcut sayımlar ve taslaklar etkilenmez.

### D. Güncelleme Öncesi Taslaklar ve Eski İstemciler
- Güncellemeden önce telefonda kaydedilmiş raf taslakları yeni sürümde otomatik olarak uyumlu biçime geçirilerek açılır; veri kaybı olmaz.
- Henüz güncellenmemiş telefonlar veya masaüstü sayım akışı, sunucunun geriye dönük uyumlu uç noktaları sayesinde çalışmayı sürdürür.
