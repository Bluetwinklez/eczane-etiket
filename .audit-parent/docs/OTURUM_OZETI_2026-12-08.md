# Eczam — Çalışma Özeti (5–8 Aralık 2026)

Bu belge, bu sohbette yapılan bütün işlerin özetidir. Her iş test edilip GitHub'da `main` dalına birleştirildi. En sonda **senin yapman gerekenler** var.

Depo: `Bluetwinklez/eczane-etiket` · Çalışma dalı: `claude/eczanem-programi-x46giz`

---

## 1. Birleştirilen işler (PR listesi)

| PR | Ne yapıldı |
|----|------------|
| #184 | Görev güncellemede denetim; boş indirim limiti sıfırlamasın; yedek şifresi yazı olsun |
| #185 | Etiket programı: ana ekran yenilendi, 12 yeni kolaylık, bilgisayarda Python yoksa otomatik kurulum |
| #186 | Etiket programı: yeni görünüm (canlı temalar) ve İlaç Rehberi |
| #187 | Etikette uzun ilaç adı taşmasın, ambalaj iki kez yazılmasın; bozuk yedek kod listesi girişi düşürmesin |
| #188 | Etiket programı: güvenli geri yükleme, otomatik günlük yedek, Türkçe CSV içe aktarma |
| #189 | Etiket programı: uydurma tutar kaldırıldı, teslim fişi ve gün sonu özeti düzeltildi; sayım ve emanette adet sınırı |
| #190 | Etiket programı: doz aşımı ve etkileşim uyarıları düzeltildi, dar ekranda üst menü; mal kabul ve kasada üst sınır |
| #191 | Tek dosyalık kurulum sihirbazı: **Eczam-Kurulum.exe** |
| #192 | Başka bir yardımcının PR'ı: incelendi, #195'in içinde birleştirildi, kendisi kapatıldı |
| #193 | Tam tarama: bulunan hatalar düzeltildi; "Etiket Programı Ayarları" penceresi düzenlendi |
| #194 | Erişilebilirlik: rolü olmayan kutularda `aria-label` kalmasın |
| #195 | Etiket 1.14.2: Türkçe büyük harf ve aramalar; kurulum güncelleme denetimi yalnızca gerçek sürüme baksın |
| #196 | Alış faturaları: küçük resimli tablo, fatura görüntüleyici, süzgeçler, Excel ve CSV |
| #197 | **Reçete Kontrol** (yeni modül): rapor, tanı, doz, yaş/cinsiyet kontrolü |
| #198 | PDF fatura yükleme, elle fatura girişi, reçeteleri toplu kontrol; etiket 1.14.3 |
| #199 | **Stok Analizi** (yeni sayfa): çok satan, satmayan, bitecek ürünler ve SKT riski |

---

## 2. Eczane Etiket (masaüstü etiket programı)

**Görünüm ve kullanım**
- Ana ekran baştan yapıldı:
  - Hap şeklinde menü; sığmayanlar "⋯" menüsüne gider.
  - Kartlar ve komut paleti.
  - Taslaklar, favoriler ve doz saati.
- Gönderdiğin örnek resimlerdeki gibi **canlı, renkli temalar** eklendi. Temalar yalnızca etiket programında; Eczam web paneline dokunulmadı.
- **İlaç Rehberi** eklendi: ilaç bilgileri, majistral bilgiler ve SUT/rapor kuralları. Hepsi genel bilgiden yazıldı, resmi kaynak değil; ekranda uyarı var.
- Ayarlar penceresinin başlığı **"Etiket Programı Ayarları"** oldu:
  - Sekme adları kısaldı.
  - "Kapat" düğmesi her zaman görünür.
  - Pencere ekran boyutuna göre açılır.
- Pano kaydırılabilir oldu; kartlardaki farklı renkli kutular gitti.

**Düzeltmeler**
- Uzun ilaç adı etikette taşmıyor; ambalaj iki kez yazılmıyor; barkod ile saklama notu çakışmıyor.
- **Türkçe büyük harf düzeldi.** Eskiden "GÜNDE IKI KEZ" basılıyordu, artık "GÜNDE İKİ KEZ" basılıyor. Aramalarda Türkçe harf farkı gözetilmiyor; "ışık" yazınca "IŞIK" bulunuyor.
- Doz aşımı ve etkileşim uyarıları güvenilir hâle geldi.
- **Uydurma fiyat ve tutarlar kaldırıldı:** etiket programı ilaç fiyatı tutmuyor.
- Bozuk `history.json` ya da `stock.json` dosyası programı çökertmiyor.
- **Hızlı Yapıştır (1.14.3):**
  - "1.", "2)", çizgi ya da tanınmayan barkod satırları artık adı boş ilaç olarak listeye eklenmiyor.
  - Görünmez karakterler temizleniyor; bu yüzden eşleşmeyen ilaçlar artık eşleşiyor.

**Yeni özellikler**
- Güvenli yedekten geri yükleme ve otomatik günlük yedek.
- Türkçe CSV ile ilaç listesi içe aktarma.
- Teslim fişi ve gün sonu özeti (PDF).
- İlk açılış penceresi ve yakınlaştırmalı önizleme.

**Sürüm:** şu an **1.14.3**. Yayınlanmış son sürüm 1.14.0.

---

## 3. Kurulum sihirbazı (Eczam-Kurulum.exe)

- Etiket programı ile Eczam web panelini tek seferde kuran bir Windows kurulum dosyası hazırlandı (Inno Setup).
- GitHub üzerinde her değişiklikte Windows'ta **gerçekten derlenip deneniyor**: kurma, güncelleme, kaldırma ve veri taşıma.
- Hiçbir yerde abonelik, ödeme, lisans ya da deneme ekranı yok.
- Hazır giriş: **admin / admin123**. İlk girişte şifre değiştirilir.
- Güncelleme denetimi yalnızca gerçek, yayınlanmış sürüm etiketlerine bakıyor.

---

## 4. Eczam web paneli

### 4.1 Alış Faturaları (fotoğraftan tabloya)
- **Fatura gönderme:** Faturanın fotoğrafı, PDF'i ya da e-Fatura XML'i gönderilir; yapay zeka satırları tabloya döker.
  - **PDF:** sayfalar tarayıcıda resme çevrilir, en fazla 6 sayfa.
  - Yüklerken ilerleme çubuğu görünür.
  - Dosyalar sürükleyip bırakılarak da yüklenebilir.
- **Liste ve görüntüleyici:**
  - Listede her faturanın küçük resmi var.
  - Tıklayınca **taranan fatura büyük açılır**: yakınlaştır, döndür, sayfa ve fatura değiştir, klavye kısayolları.
  - Detay ekranında üzerinde çalışılan satır vurgulanır.
- **Süzme ve özet:**
  - Durum ve tedarikçi süzgeci; ürün adı ya da barkodla arama; sütuna göre sıralama.
  - Özet kartları: toplam, KDV, onay bekleyen, okunamayan, stoğa alınan.
- **Excel ve CSV:** ekranda süzülen faturalar aynı sırayla aktarılır; Excel'de toplam satırı var.
- **Elle giriş:**
  - **"Elle fatura gir"** düğmesi fotoğrafsız boş bir fatura açar.
  - Okunamayan faturada **"Satırları elle gir"** düğmesi çıkar.
- Yapay zeka anahtarı girilmemişse açık bir uyarı çıkar.

### 4.2 Reçete Kontrol (yeni — EczAILabs'ın özellikleri kendi yolumuzla)
EczAILabs'ın herkese açık sayfaları incelendi. Onlardan metin, kod listesi ya da logo alınmadı. Kredi, paket ya da sınır yok.

- **İlaç bazında kontrol:**
  - Kontroller: rapor (var mı, süresi, branş), tanı (ICD-10), günlük doz ve yaş/cinsiyet.
  - Doz, "500 MG" ve "3x1" gibi kullanım bilgisinden kendiliğinden hesaplanır.
  - Reçete tarihi eskiyse uyarır.
- **Sonuç:** Her ilaç "Hata bulunamadı / İncele / Hatalı" sonucu ve bir satırlık neden alır. Reçete, ilaçlarından en kötü sonucu alır.
- **Elle işlemler:**
  - Sonuç elle değiştirilebilir; kimin değiştirdiği yazılır, "otomatik"e dönülebilir.
  - "Kendim kontrol ettim" işareti ve not dizisi.
  - Kopyalama, yazdırma, önceki ve sonraki reçeteye geçiş.
- **İş listesi ve toplu kontrol:**
  - Sayaçlar aynı zamanda süzgeç olarak çalışır.
  - WhatsApp ya da Excel'den **reçete numaraları yapıştırılarak** bekleyen iş listesi oluşturulur.
  - Seçilen reçeteler **toplu kontrol** edilir.
  - Ana sayfada "Bakılacak reçete (bu ay)" satırı görünür.
- **Kurallar:**
  - Kuralları eczacı ekler, düzeltir ya da kapatır. Her genel kontrolün yanında "Kapatırsam ne olur?" açıklaması var.
  - **8 hazır kural "doğrulanmadı" rozetiyle** gelir.
- Hasta adı ve TC saklanmaz.
- Sonuçlar **karar desteğidir, resmi SGK kararı değildir**.

### 4.3 Stok Analizi (yeni)
- Dönem: son 30, 60, 90, 180 ya da 365 gün.
- **Ürün durumları:** çok satan, satmayan (rafta bekleyen para ile), bitecek veya tükenen, yavaş giden, satışı artan veya düşen, SKT riski, miadı geçmiş. Kartlara tıklayınca liste o duruma göre süzülür.
- **Her ürün için:** stok değeri, ciro ve kâr, ABC sınıfı, kaç gün yeteceği, son satış tarihi.
- **SKT takibi:**
  - Miadı 180 gün içinde dolacak partiler listelenir.
  - Satış hızıyla, en yakın SKT'li parti önce verilerek, miat dolmadan kaç kutunun satılacağı tahmin edilir.
  - Öneri çıkar: depoya iade, şube transferi, kampanya ya da "önce bunu verin".
- Excel'e aktarma: Özet, Ürünler ve SKT sayfaları.
- Hesaplar, stoğa alınan iadeleri ve satış indirimlerini hesaba katar. Sonuçlar geçmiş hıza dayalı tahmindir.

### 4.4 Tam test ve hata taraması bulguları
- **Sayfa taraması:** 3 rol (yönetici, eczacı, kasiyer) × tüm menü sayfaları açıldı.
- **Bozuk girdi taraması:** en son 163 uca 37.496 istek gönderildi; gerçek sunucu hatası çıkmadı. Daha önce 26.840 istekle yapılan taramada bulunan hatalar #193'te düzeltildi.
- **Ekran görüntülerinden yakalanan hatalar:**
  - Fatura sayfa resimleri oval kırpılıyordu.
  - Tarama, ekran görüntüsünü sayfa yüklenmeden alıyordu.
  - İkisi de düzeltildi.
- **Testlerin yakaladığı eksikler:**
  - Reçete Kontrol tabloları yedeğe girmiyordu.
  - İki kez gönderilen dönem parametresi sessizce 30 gün kabul ediliyordu.
  - İkisi de düzeltildi.
- Ayrıca düzeltildi:
  - Satış ve kasada miktar ve tutarlara üst sınır.
  - Satışı olan kullanıcı silinemiyor (pasif yapılıyor).
  - Erişilebilirlik hataları.

### 4.5 Zamanlayıcı (otomatik geliştirme)
- **"Eczam sürekli geliştirme"** görevi **3 saatte bir** çalışıyor (her saat :17'de, UTC).
- Komutunda şunlar var: tam test ve hata taraması, fatura, Reçete Kontrol ve Stok Analizi'nin sıradaki adımları, etiket programı kuralları.
- Biten işler yeniden yapılmasın diye her turdan sonra güncelleniyor.

---

## 5. Son test sonuçları (#199)

| Takım | Sonuç |
|------|-------|
| Web birim testleri | 573 / 573 |
| Tarayıcı (Playwright) | 25 / 25 |
| CSP | 1 / 1 |
| Mobil | 24 / 24 |
| Etiket programı (Python) | 305 / 305 |
| npm audit | 0 açık |
| Kurulum sihirbazı (Windows'ta derle ve dene) | Yeşil |

---

## 6. Dürüstlük notları

- Gerçek SGK **Medula**, **İTS**, **Netgsm**, gerçek yazıcı ve gerçek güncelleme geri alma burada **denenemedi**. Kod hazır, ama canlı bağlantı test edilmedi.
- Reçete Kontrol'deki hazır kurallar, İlaç Rehberi'ndeki SUT bilgileri ve etiket programındaki doz ve etkileşim listesi **genel bilgiden** yazıldı; **resmi değil, doğrulanmadı**.
- `baslat.bat` yalnızca Windows'ta çalışır; burada çalıştırılamadı, yalnızca yapısı test edildi.
- Yapay zekalı fatura okuma için anahtar girilmeden fotoğraflar okunmaz; o sırada satırlar elle girilebilir.

---

## 7. Sırada ne var (zamanlayıcı yapacak)

**Fatura**
- Onaydan önce kontrol listesi:
  - Satır toplamı ile fatura toplamı tutuyor mu?
  - KDV oranı mantıklı mı?
  - Aynı fatura numarası daha önce girildi mi?
  - Tanınmayan barkod var mı?
- Tedarikçi bazında aylık toplam.
- Telefon uygulamasında küçük resim, görüntüleyici ve PDF.

**Reçete Kontrol**
- Bekleyen numarayı Medula köprüsünden doldurma.
- Yüklü resmi SUT listelerini (EK-4/D, EK-4/F) kontrole bağlama.
- Medula uyarı kodları ve "hangi branş hangi raporu yazar" sayfaları.
- Tanıya göre çapraz satış önerisi.
- Görevlere "SGK ret", "Doktor aranacak" gibi etiketler.

**Stok Analizi**
- Analizden doğrudan sipariş oluşturma.
- Geçen yılın aynı dönemiyle karşılaştırma.
- Kategori ve tedarikçi görünümü.
- Haftalık "bitecek / SKT riski" bildirimi.

**Etiket programı**
- `medula_watcher.py`, `diagnostics.py` ve `translator.py` incelenecek.
- Şekli denetlenmeden okunan JSON dosyaları incelenecek.
- İlaç Rehberi'nin küçük ekrandaki görünümüne bakılacak.

---

## 8. SENDEN BEKLENEN (yapılması gerekenler)

1. **v1.14.3 sürümünü yayınla.** Bu oturumdan sürüm oluşturulamıyor; GitHub bunu engelliyor.
   - GitHub → depo → **Releases** → **Draft a new release**
   - Tag: `v1.14.3` (main dalından) → **Publish release**
   - "Eczam-Kurulum.exe" iş akışı kurulum dosyasını sürüme ekler.
2. **Yapay zeka anahtarını gir.** Fatura fotoğrafı okuma için gerekli: Eczam → **Sistem Durumu → Yapay Zeka Bağlantısı** → Claude API anahtarı. Anahtarı sohbete yapıştırma.
3. **Reçete Kontrol kurallarını gözden geçir.** Reçete Kontrol → **"Kurallar ve genel kontroller"** bölümündeki 8 hazır kuralı güncel SUT metniyle karşılaştır; yanlışları düzelt ya da kapat.
4. **Kurulumu kendi bilgisayarında dene.** `Eczam-Kurulum.exe` ile kur, admin / admin123 ile gir ve şifreyi değiştir.
5. **Medula ve İTS bilgilerini gir (istersen).** Canlı bağlantı için eczanenin kendi bilgileri, kurulumdaki `.env` dosyasına yazılır. Bu bilgileri sohbete yazma. Canlı bağlantı burada denenemedi; ilk kullanımda sonuçları kontrol et.
6. **Bekleyen Dependabot güncellemeleri varsa** kendin birleştir; bunları kendiliğimden birleştirmiyorum.
