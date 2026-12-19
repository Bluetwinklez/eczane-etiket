# Karekodla Raf Sayımı — Kontrollü Pilot Planı

Bu pilot, Eczam iOS ve mobil web karekodla raf sayımı akışını gerçek raflarda ve gerçek telefon kameralarıyla, **canlı stoğa hiçbir değişiklik yazmadan** doğrulamak için hazırlanmıştır.

> [!IMPORTANT]
> **Canlı stok yazımı kapalıdır.** Pilot boyunca oluşturulan sayım oturumu yalnızca okuma, eşleştirme ve karşılaştırma için kullanılır. Bilgisayarda **Sayımı tamamla / Stoğu güncelle** onayı **verilmez**; pilot bitince deneme sayımı iptal edilir.

---

## 1. Kapsam ve Ön Koşullar

- **Hedef cihazlar (ikisi de ayrı ayrı denenir):**
  1. **iPhone 13 Pro** (390 × 844 pt, yüksek çözünürlüklü arka kamera, fener destekli)
  2. **Küçük ekranlı iPhone** (iPhone SE ölçüsü, 375 × 667 pt — alt kontroller, büyük yazı ve tek elle kullanım doğrulaması)
- **Test seti:** Kimliği önceden bilinen ve referans listesi çıkarılmış **100 test kutusu**.
  - Gerçek hasta verisi, reçete bilgisi veya eczane dışı kişisel veri kullanılmaz.
  - Pilot kayıt tablolarına hasta adı veya hassas veri yazılmaz; ürün adları ve seri numaraları yalnızca pilot referans listesinde (yerel) tutulur.
- **Ortam:**
  - Eczane yerel ağına bağlı güncel Eczam sunucusu (pilot öncesi tam yedek alınmış olmalıdır).
  - Telefonda **Profil → Karekod menüsü** açık olmalıdır.
  - Her iki cihazda da test öncesinde pil en az %50 olmalı, kamera izni verilmiş olmalı ve pil/ısınma gözlemi not edilmelidir.

---

## 2. 100 Kutuluk Test Setinin Dağılımı

100 kutu, gerçek eczane raflarında karşılaşılan tüm zorlayıcı koşulları kapsayacak biçimde tek bir deneme rafına (ör. `Pilot Raf 1`) yerleştirilir ve yerleştirme öncesi **referans listesi** (GTIN, seri no, parti, SKT, ürün adı) elle doğrulanarak kilitlenir.

| Grup | Adet | Yerleşim ve Koşul | Beklenen Davranış |
|---|---:|---|---|
| **A. Yan yana dizilim** | 15 | Dar aralıklarla yan yana dizili standart kutular | Aynı karede birden fazla kod ayrı ayrı çerçevelenir ve birer kez onaylanır |
| **B. Üst üste dizilim** | 10 | İki veya üç sıra üst üste istiflenmiş kutular | Üst ve alt sıradaki okunabilir kodlar karışmadan ayrı ayrı sayılır |
| **C. Yakın ve küçük kodlar** | 10 | Küçük kutulu/ampul/damla ambalajları, birbirine yakın küçük DataMatrix'ler | Yakınlaştırma (1× / 2×) veya yaklaşma ile doğru ayrıştırılır, komşu kodla karışmaz |
| **D. Parlak / yansımalı ambalaj** | 10 | Jelatinli, parlak baskılı veya tavan ışığı yansıtan kutular | Açı değiştirme / dokunarak odaklama ile okunur; hatalı kod üretmez |
| **E. Düşük ışık** | 10 | Raf içi gölgeli veya loş köşe (fener kapalı + fener açık deneme) | Fener açılarak okunur; fener kapatılınca / ekrandan çıkınca söner |
| **F. Farklı açılar** | 10 | 20°–45° eğik, ters veya dikey yerleştirilmiş kutular | Yön bağımsız okunur; çerçeve kutu hareket edince eski yerden kalkar |
| **G. Kısmen kapalı ve hasarlı kodlar** | 10 | Kısmen etiketle örtülü, çizik, silik veya köşesi kıvrılmış kodlar | Okunabilenler doğru ayrıştırılır; okunamayanlar **sayılmış kabul edilmez**, bozuk kod düz barkoda düşürülüp yanlış ürün eklenmez, kontrol/manuel listeye alınır |
| **H. Aynı ürünün farklı kutuları** | 15 | Aynı GTIN'e sahip farklı seri numaralı kutular (en az 2 farklı parti / SKT grubu dahil) | Her seri ayrı onaylı kutu sayılır; raf özetinde farklı parti ve SKT'ler **ayrı satırlarda** görünür |
| **I. Önceden okutulan kutular (tekrar)** | 10 | 1. geçişte okutulmuş kutuların kameraya yeniden gösterilmesi (aynı cihaz + ikinci cihaz) | **Mor ok (tekrar)** olarak işaretlenir; onaylı adet **artmaz**, çift kayıt oluşmaz |

> [!NOTE]
> Grup I (önceden okutulan kutular), 100 özgün referans kutusunun içinden seçilen 10 kutunun yeniden gösterilmesiyle de uygulanabilir; bu durumda toplam özgün referans kutusu 100 olarak korunur. Katalogda olmayan veya bilerek hasarlı bırakılmış kutular referans listesinde **"referans dışı / okunamayan"** olarak işaretlenir ve başarı hesabında sayılmış kabul edilmez.

---

## 3. Pilot Uygulama Adımları (İki Geçiş)

### Hazırlık
1. Eczacı hesabıyla bilgisayarda **Stok Sayımı → Yeni Karekod Sayımı** başlatın (açıklama: `Pilot Deneme - Stok Onaysız`).
2. `Pilot Raf 1` için elle sayım yapın; geçen süreyi kronometreyle ölçün ve 100 kutuluk referans listesini sabitleyin.
3. İlk cihazda (**iPhone 13 Pro**) **Karekod → Yeni raf** ile `Pilot Raf 1` bölümünü açın.

### 1. Geçiş (Ana Tarama)
1. Kronometreyi başlatın ve telefonu raf boyunca yavaş, sabit hızla kaydırın.
2. Parlak ambalajda hafif açı verin; loş bölgede feneri açın; küçük kodlarda dokunarak odaklayın.
3. Ekrandaki dört sayacı (**Onaylı**, **Bekleyen**, **Tekrar**, **Kontrol**) ve canlı çerçeve simgelerini (yeşil tik, sarı saat, mor ok, kırmızı ünlem) gözlemleyin.
4. Grup I'deki 10 önceden okutulmuş kutuyu tekrar kameradan geçirin; mor ok uyarısının geldiğini ve onaylı sayacın artmadığını doğrulayın.
5. 1. geçiş sonunda kronometreyi durdurun ve 1. geçiş değerlerini tabloya işleyin.

### 2. Geçiş (Eksik Tamamlama ve Doğrulama)
1. 1. geçişte işaretsiz kalan (okunmayan) veya kontrol gereken kutular için kronometreyi tekrar başlatın.
2. Raf üzerinden ikinci bir geçiş yapın; okunamayan hasarlı/kısmen kapalı kutuları kamerada zorlamadan **Kontrol** / **Yeniden okut** veya **Okunamayan kutular kontrol listesi** akışıyla işleyin.
3. **Raf özeti** ekranını açın:
   - Bekleyen kutu varsa **Şimdi gönder** ile tüm bekleyenlerin `0` olmasını bekleyin.
   - Farklı parti ve SKT'ye sahip aynı ürünlerin ayrı satırlarda listelendiğini doğrulayın.
   - **Rafı bitir** ekranında kapanış kontrolünü inceleyin ve rafı kapatın (**stok değişmez**).
4. Bilgisayarda **Sayım Sonucu** ekranından sunucudaki onaylı kayıtları referans listesiyle tek tek karşılaştırın.
5. Aynı 100 kutuluk seti ikinci cihazda (**küçük ekranlı iPhone**) yeni bir deneme rafında (`Pilot Raf 2`) tekrarlayın; ayrıca büyük yazı boyutu ve VoiceOver erişilebilirliğini kontrol edin.
6. Pilot bitince bilgisayarda deneme sayımını **iptal edin** (canlı stoğa hiçbir kayıt yazılmaz).

---

## 4. Ölçüm Tablosu

Her iki cihaz için aşağıdaki tablo eksiksiz doldurulur:

| Ölçüt | iPhone 13 Pro | Küçük Ekranlı iPhone (SE) | Elle Sayım (Referans) |
|---|---:|---:|---:|
| **Toplam test kutusu (referans)** | 100 | 100 | 100 |
| **Referansta okunabilir kutu sayısı** | | | |
| **Referansta olmayan / fiziksel okunamayan kutu** | | | |
| **1. geçişte okunan (onaylı)** | | | — |
| **2. geçişte okunan (ek onaylı)** | | | — |
| **Toplam onaylı kutu (1. + 2. geçiş)** | | | |
| **Okunamayan kutu sayısı** | | | — |
| **Tekrar algılanan (mor ok) sayısı** | | | — |
| **Hatalı kabul sayısı** (yanlış ürün / bozuk tarih / kapsam dışı kabul) | | | — |
| **Çift kayıt sayısı** (aynı seri iki kez sayıldı) | | | — |
| **1. geçiş süresi (sn)** | | | — |
| **2. geçiş süresi (sn)** | | | — |
| **Toplam süre (sn)** | | | |
| **Elle sayıma göre fark (adet)** | | | 0 |
| **Elle sayıma göre süre farkı (sn / %)** | | | 0 |
| **Cihaz gözlemi** (ısınma, donma, pil düşüşü, dokunma alanı) | | | — |

### Zorlayıcı Grup Bazlı Kırılım

| Grup | Adet | 1. Geçişte Okunan | 2. Geçişte Okunan | Okunamayan | Hatalı Kabul | Notlar |
|---|---:|---:|---:|---:|---:|---|
| A. Yan yana | 15 | | | | | |
| B. Üst üste | 10 | | | | | |
| C. Yakın ve küçük kodlar | 10 | | | | | |
| D. Parlak / yansımalı ambalaj | 10 | | | | | |
| E. Düşük ışık | 10 | | | | | |
| F. Farklı açılar | 10 | | | | | |
| G. Kısmen kapalı / hasarlı | 10 | | | | | |
| H. Aynı ürünün farklı kutuları | 15 | | | | | |
| I. Önceden okutulan (tekrar) | 10 | — | — | — | | |

---

## 5. Başarı ve Geçiş Ölçütleri

Pilotun **BAŞARILI** sayılması için aşağıdaki koşulların **tamamı** sağlanmalıdır:

1. **Referans eşitliği:** Sunucuda onaylanan toplam kutu listesi, okunabilir referans listesiyle birebir eşittir (`elle sayıma göre fark = 0`).
2. **Sıfır kayıp:** Referansta okunabilir durumdaki hiçbir kutu sessizce kaybolmaz (`kayıp = 0`).
3. **Sıfır fazladan ekleme:** Hatalı kabul ve çift kayıt kesinlikle sıfırdır (`hatalı kabul = 0`, `çift kayıt = 0`).
4. **Referans dışı / okunamayan kuralı:** Referansta olmayan, katalog dışı veya fiziksel olarak okunamayan hiçbir kutu **sayılmış kabul edilmez**; yalnızca kontrol/inceleme listesinde yer alır.
5. **Kapanış ve stok güvenliği:** Bekleyen kutu veya çözülmemiş kontrol varken raf sessizce kapanmaz; raf bitirildiğinde canlı stok değişmez.
6. **Küçük ekran ve erişilebilirlik:** Küçük ekranlı iPhone'da alt düğmeler (Duraklat, Liste, Geri al, Elle giriş, Rafı bitir) taşmaz, üst üste binmez ve tek elle erişilebilir durumdadır.

---

## 6. Başarısızlık Durumunda Yapılacaklar

- Hatalı kabul, çift kayıt veya kayıp **0'dan büyük** çıkarsa canlı sayıma geçilmez.
- Hatanın hangi grupta (ör. parlak ambalaj, küçük kod, ağ kesintisi) oluştuğu tarih, cihaz modeli, iOS sürümü ve ekran görüntüsü (seri no/hasta verisi içermeden) ile kaydedilir.
- Gerekirse telefonda **Profil → Karekod menüsü** anahtarı kapatılarak eski tarama ekranına hemen dönülür (`docs/KAREKOD-KILAVUZ.md` geri dönüş adımları).
