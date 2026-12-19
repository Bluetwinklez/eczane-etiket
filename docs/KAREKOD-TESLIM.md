# Karekodla Raf Sayımı ve iOS — Teslim Raporu

- **Referans temel:** `34fca1d` (Fatura paketi 26) ve `#429` (`2e0f009`, ilk karekod raf sayımı)
- **Kapsanan çalışma aralığı:** `86ae3d3` (`#453`) — `968cd03` (`#466`), toplam **14 birleştirilmiş commit**, **50 değişen dosya** (+12.258 / -794 satır)
- **Hedef:** Eczam mobil web ve iOS kabuğunda karekodla çoklu raf sayımının veri doğruluğu (P0), yenilenen telefon ekranları (P1), iOS kararlılığı, çok telefonlu sayım / raf etiketi / SKT-fark analizi / kapatılabilir ek özellikler (P2) ve büyük sayım performansı.

> [!NOTE]
> Bu çalışma **Hızlı Kip** altında hazırlanmıştır; testler yazılmış ancak toplu test aşaması (`99 Toplu test`) henüz çalıştırılmamıştır. Aşağıdaki test sayıları ve performans çalışma süreleri toplu testten sonra doldurulmak üzere boş bırakılmıştır.

---

## 1. Başlangıçta Bulunan Hatalar ve Codex Bulgularından Doğrulananlar

`34fca1d` ve `#429` tabanı incelendiğinde aşağıdaki bulgular doğrulanmış ve tek tek ele alınmıştır:

### Doğrulanan P0 (Veri Doğruluğu) Bulguları
1. **Rafın son paketten önce kapanabilmesi (Codex P0-5 / PDF s.2 bulgu 1):** 200'lük paket sınırında (ör. 201 kutu = 200 + 1) ilk paketle `durum: 'bitti'` gönderilebiliyor, ikinci istek kesildiğinde son kayıt beklerken raf kapanmış görünebiliyordu.
2. **Onaylı ve bekleyen sayaçlarının karışması (Codex P0-1 / PDF s.2 bulgu 2):** Sunucu yanıtı gelmeden okutulan kutular "sayıldı / onaylı" gibi görünüyor, bir ürün katalog dışı dönünce sayı sonradan düşüyordu.
3. **Tekrar gönderimde ilk iş sonucunun bozulabilmesi (Codex P0-2 / PDF s.2 bulgu 3):** Yanıtı kaybolan bir kayıtta sunucudan `zaten` / `ayni_okuma` döndüğünde ürün kimliği boş (katalog dışı / kapsam dışı) olsa bile istemci bunu kabul edilmiş gibi işleyebiliyordu.
4. **GS1 tarih doğrulama açığı (Codex P0-3 / PDF s.2 bulgu 4):** Karekod çözücüsü `31 Şubat` gibi takvimde olmayan tarihleri kabul ediyordu; bozuk karekodların düz barkoda düşürülüp yanlış kutu eklemesi riski vardı.
5. **Açık veya eksik raf varken stok onayının durmaması (Codex P0-6/7 / PDF s.2 bulgu 5):** `/api/sayimlar/:id/tamamla` yolu, açık veya duraklatılmış rafları sessizce bitmişe çevirip stoğu güncelleyebiliyordu; eşzamanlı iki onay isteğine karşı sürüm kilidi yoktu.
6. **Yerel depolama ve hesap yalıtımı eksikleri (Codex P0-4):** Kalıcı yazma doğrulanmadan güvenli kayıt varsayımı yapılıyor; depolama hatası / kota doluluğunda tarama durdurulmuyor; çıkışta bekleyen kuyruk başka hesaba sızma veya sessizce silinme riski taşıyordu.

### Doğrulanan iOS ve Arayüz Bulguları
7. **Satış fişindeki "Hastaya kullanım notu gönder" düğmesinin örtülmesi (Codex P1-5 / PDF s.7 bulgu 1):** Ürün ekleme başarı mesajı (toast) fiş açılırken düğmenin üstünde kalarak ilk dokunuşu engelleyebiliyordu (WebKit gözlemi ~1,9 sn).
8. **Turuncu açılış ekranında uzun bekleme ve kurtarma eksikliği (Codex P1-5 / PDF s.7 bulgu 2):** iOS 26.2'de bir denemede ~35 sn bekleme gözlenmişti; açılış evrelerini (kabuk, sunucu keşfi, web görünümü, ilk içerik) ayrı ölçen zamanlama ve veri kaybetmeden kurtarma/yeniden deneme akışı yoktu.

---

## 2. Düzeltilen Hatalar (Commit Bazlı)

| Commit / PR | Alan | Yapılan Düzeltme |
|---|---|---|
| `86ae3d3` (#453) | **P0-1 Sayaçlar** | Onaylı, bekleyen, tekrar ve kontrol sayaçları tek merkezde (`raf-sayim-cekirdek.js`) ayrıldı. Yanıt gelmeden 0 onaylı / N bekleyen görünür; "Sayıldı" yalnızca sunucu kabulünden sonra gösterilir. Kamera, son kutu kartı, çevrimdışı taslak ve web sonucu aynı tanımları kullanır. |
| `ea99a55` (#454) | **P0-3 GS1 Tarih** | `gs1.js` içinde gerçek takvim doğrulaması (31 Şubat, geçersiz ay, artık yıl) eklendi; mevcut `00` gün uyumluluğu korundu. Bozuk karekod düz barkoda düşürülmez; belirsiz tarih incelemeye ayrılır. SKT uyarısı fiziksel sayım adedinden ayrıldı. |
| `09c3227` (#455) | **P0-4 Yerel Kayıt** | Telefonda kalıcı kayıt gerçekleşmeden güvenli kayıt mesajı verilmez; yazma hatası / kota doluluğunda okuma durur ve "Tekrar dene" sunulur. Bağlantı durumu yalnızca gerçek sunucu yanıtıyla doğrulanır. Kuyruk `şube + kullanıcı + sayım + raf` ile sınırlandı; çıkışta bekleyen kayıtları çözme yolu eklendi; eski taslak geçişi (`taslakGecir`) sağlandı. |
| `3f3f543` (#456) | **P0-5 Paket ve Kapanış (+ P0-2 İlk Sonuç)** | 200'lük ara paketler `durum: 'acik'` gönderir; tüm paketler onaylanmadan hiçbir pakete `bitti` konmaz. Her okumanın ilk iş sonucu `sayim_okuma_yanitlari` tablosunda saklanır; yanıt tekrarı (`ayni_okuma`) ilk sonucu korur, katalog dışı kaydı kabul edilmişe çevirmez. Son sıra numarası, beklenen kayıt ve sunucu sürümü uyuşunca ayrı, tekrar güvenli `/bolum-kapat` isteği yapılır. |
| `1749355` (#457) | **P0-6/7 Raf Teslimi, Stok Onayı ve Yetki** | Sayım başında katılan cihazlar ve atanmış raflar kaydedilir; çevrimdışı taslaklar eşleşene kadar ayrı (`cevrimdisi_bekleyen`) tutulur. Açık, duraklatılmış, eksik aktarılmış veya kontrol bekleyen raf varken `/api/sayimlar/:id/tamamla` gerekçeli reddedilir. Stok onayı `surum` kontrolüyle tek işlemde yalnız bir kez uygulanır; sayılmayanlar sıfırlanmaz; hareket belirsizliği olan satırlar yeniden sayıma ayrılır. Kayıp cihaz için yalnız yetkilinin gerekçeli raf iptali ve yeniden atama yolu eklendi. |
| `41c8944` (#464) | **P1-5 iOS Fiş ve Açılış** | Fiş açılırken önceki bildirimler kapatılarak "Hastaya kullanım notu gönder" düğmesinin örtülmesi giderildi. `AppDelegate.swift` ve `baglan.js` içine evre bazlı açılış süre ölçümü (`eczamAcilis`), 12 sn zaman aşımı ve taslağı silmeden kurtarma ("Tekrar dene", "Ağda ara", "Kayıtlı sunucu", "Taslağı aç") eklendi. |

---

## 3. Eklenen Özellikler ve Yenilenen Ekranlar

### Yenilenen Telefon ve Web Ekranları
1. **Ekran 1 — Karekod Ana Menüsü (`f4f6af9`, #458):** Alt menüdeki 4. sekme (`Tara`) aynı sırada `Karekod` menüsüne dönüştürüldü (`eczam:karekod-menu` anahtarıyla kapatılabilir). Menü açıldığında kamera başlamaz. Üst kırmızı kartta devam eden raf, onaylı/bekleyen sayaçlar ve "Taramaya devam et"; altında Yeni raf, Raf özeti, Ürün sorgula, Notlar'a aktar, Raflarım ve Ayarlar yer alır. İlk kullanım, yetkisiz rol, yarım kalan taslak ve tamamlanan raf durumları gerçek kayıtlardan üretilir.
2. **Ekran 2 — Tam Ekran Çoklu Tarama ve Kamera (`1dc4a05`, #459):** Üstte raf adı, fener, onaylı/bekleyen/tekrar sayaçları; canlı kamera üzerinde her okunan kodun gerçek koordinatında çerçeve ve simge+metin (yeşil tik, sarı saat, mor ok, kırmızı ünlem). Kırpma/yakınlaştırma/ölçek hizalaması ve hareketle eski çerçeveyi temizleme eklendi. Altta son kutu kartı, elle giriş (serisiz barkodda adet onayı), gerekçeli geri alma, liste, Duraklat/Devam et ve Rafı bitir yer alır. Dokunarak odaklama, desteklenen cihazda fener, izin reddi/arka plan/ekran kilidi yönetimi ve 44 × 44 pt dokunma alanı hedefleri uygulandı.
3. **Ekran 3 ve 4 — Raf Özeti ve Kapanış Kontrolü (`c328939`, #460):** Kırmızı başlık, dört dokunulabilir filtre sayacı, ürün/barkod/seri/parti araması, aynı ürünün farklı parti ve SKT'lerini birleştirmeyen satırlar, role göre seri ayrıntısı, bekleyenler için "Şimdi gönder", kontrol gerekenler için "Yeniden okut" ve gerekçeli inceleme eklendi. "Rafı bitir" önce kapanış kontrolü ekranını açar ve kalan işleri gösterir.
4. **Web Sayım ve Etiket Ekranları (`0947bc5`, `51e6fd2`, `a1797e0`):** `web/public/js/views/sayim.js` içinde çok telefonlu canlı takip (cihazlar, aktif raf, bekleyen sayısı, son senkron, aynı raf uyarısı), SKT raporu, fark analizi ve yalnız fark çıkan ürünlere ikinci sayım akışı; `web/public/js/views/etiketler.js` içinde akıllı raf etiketi oluşturma ve PDF indirme eklendi.
5. **iOS Bağlantı ve Kabuk Ekranı (`41c8944`, #464):** `mobil-uygulama/www/index.html`, `baglan.js`, `baglan.css` ve `AppDelegate.swift` kurtarma düğmeleri ve açılış zamanlamasıyla yenilendi.

### Eklenen P2 ve Kapatılabilir Ek Özellikler
- **Çok telefonlu ortak sayım ve canlı takip (`0947bc5`, #461):** Aynı rafa giren iki cihaz uyarısı, cihaz gönderim durumu, kayıp cihaz raf iptali ve yeniden atama.
- **Akıllı raf etiketleri (`51e6fd2`, #462):** Şubeye özgü raf etiketleri (`raf_etiketleri`), A4 PDF çıktı (`export.js`), telefonda etiket okutarak raf açma; `ECZANEM_RAF_ETIKETI=0` ile sunucuda kapatılabilir.
- **SKT takibi ve fark analizi (`a1797e0`, #463):** Raf ve parti bazlı yaklaşan/geçmiş SKT listesi, yalnız fark çıkan ürünlere ikinci sayım (`sayim_ikinci_sayimlar`, `sayim_ikinci_sayim_okumalari`) ve birinci/ikinci sayım karşılaştırması.
- **Kapatılabilir ek özellikler (`968cd03`, #466):** `Karekod → Ayarlar` (`eczam:karekod-tarama`) altından 22 ek özellik (raf tarama geçmişi, son 10 kutu, yanlış raf uyarısı, raf bazlı eksik ürün / SKT, kalan raf / yüzde / tahmini süre, çalışan bazlı ilerleme, günlük rapor + Excel/PDF, yarım kalan sayım kurtarma, otomatik ek taslak, uyarlanır kamera analizi, ses/titreşim özelleştirme, sol elle kullanım, yüksek kontrast, cihaz sağlığı, manuel kontrol listesi, sayım öncesi/sonrası stok, hızlı yeniden sayım) tek tek açılıp kapatılabilir.

---

## 4. Değişen Dosyalar (50 Dosya)

`git diff --stat 19ef7dc..HEAD` çıktısına göre değişen tüm dosyalar:

- **Mobil İstemci (`web/public/mobil/`):**
  - `gs1.js`, `mobil-dil.js`, `mobil-islemler.js`, `mobil.css`, `mobil.js`, `raf-sayim-cekirdek.js`, `raf-sayim-tarayici.js`, `raf-sayim-worker.js` *(yeni)*, `raf-sayim.js`, `sw.js`
- **Web Masaüstü Arayüzü (`web/public/`):**
  - `css/style.css`, `js/views/etiketler.js`, `js/views/sayim.js`
- **Sunucu ve Veritabanı (`web/server/`):**
  - `db.js`, `export.js`, `routes/ilaclar.js`, `routes/mobil.js`, `routes/rafSayim.js`, `routes/sayimlar.js`, `sayimKarsilastir.js`, `yedek.js`
- **iOS Kabuk ve CI (`mobil-uygulama/`, `.github/`):**
  - `.github/workflows/ios-compile.yml`, `mobil-uygulama/ios/App/App/AppDelegate.swift`, `mobil-uygulama/ios/App/App/Base.lproj/Main.storyboard`, `mobil-uygulama/www/baglan.css`, `mobil-uygulama/www/baglan.js`, `mobil-uygulama/www/index.html`
- **Testler ve Test Yapılandırması (`web/tests/`, `web/e2e/`):**
  - `web/playwright.config.js`
  - `web/e2e/mobil-ios.spec.js` *(yeni)*, `web/e2e/mobil.spec.js`, `web/e2e/raf-sayim-mobil.spec.js`, `web/e2e/raf-sayim-web.spec.js`
  - `web/tests/coklu-karekod-okuma.test.js`, `web/tests/gs1-ayristirma.test.js`, `web/tests/ios-acilis.test.js` *(yeni)*, `web/tests/karekod-kamera.test.js` *(yeni)*, `web/tests/karekod-menu.test.js` *(yeni)*, `web/tests/mobil-giris.test.js`, `web/tests/mobile-products.test.js`, `web/tests/mobile-queue.test.js`, `web/tests/raf-etiketi.test.js` *(yeni)*, `web/tests/raf-sayim-cekirdek.test.js`, `web/tests/raf-sayim-coklu-cihaz.test.js` *(yeni)*, `web/tests/raf-sayim-ekstralar.test.js` *(yeni)*, `web/tests/raf-sayim-onay.test.js` *(yeni)*, `web/tests/raf-sayim-performans.test.js` *(yeni)*, `web/tests/raf-sayim-sema.test.js`, `web/tests/raf-sayim-skt-fark.test.js` *(yeni)*, `web/tests/raf-sayim.test.js`, `web/tests/sayim-karsilastir.test.js`

---

## 5. Veritabanı Değişiklikleri

`web/server/db.js` içindeki `SEMA_SURUMU` **11 → 18** olarak yükseltilmiştir. Tüm göçler `semaKur()` ve açılış göç fonksiyonu (`sayimBolumleriCheckGocunuYap()`) ile geriye dönük güvenli uygulanır:

- **CHECK kısıtı göçü:** `sayim_bolumleri.durum` değerleri `('acik', 'duraklatildi', 'bitti')` yerine `('atanmis', 'acik', 'duraklatildi', 'bitti', 'iptal', 'cevrimdisi_bekleyen')` olacak şekilde tablo göçü eklendi.
- **Yeni tablolar (tümü `web/server/yedek.js` `TABLO_SIRASI` listesine eklendi):**
  1. `sayim_okuma_yanitlari` (paketli okumalarda her okumanın ilk iş sonucu ve sıra takibi)
  2. `sayim_cihazlari` (sayıma katılan cihazlar, durum, bekleyen sayısı, gönderim durumu, aktif bölüm)
  3. `sayim_kontrol_kayitlari` (katalogda yok, kapsam dışı, bozuk, belirsiz SKT, hareket belirsizliği, çevrimdışı taslak inceleme kayıtları)
  4. `sayim_islem_gecmisi` (değiştirilemez sayım denetim günlüğü)
  5. `raf_etiketleri` (şube bazlı akıllı raf etiketleri)
  6. `sayim_ikinci_sayimlar` ve `sayim_ikinci_sayim_okumalari` (yalnız fark çıkan ürünler için ikinci sayım ve tekil okuma kayıtları)
  7. `sayim_baslangic_stoklari` (sayım öncesi şube stoğu anlık görüntüsü)
- **Eklenen sütunlar:**
  - `sayimlar`: `surum`
  - `sayim_kalemleri`: `yeniden_sayim`, `yeniden_sayim_nedeni`
  - `sayim_bolumleri`: `paket_surumu`, `cihaz_id`, `cihaz_adi`, `atanan_kullanici_id`, `atanmis`, `cevrimdisi_taslak`, `beklenen_kayit`, `iptal_gerekce`, `iptal_eden_id`, `iptal_zamani`, `yeniden_atama_kaynak_id`, `bekleyen_sayisi`, `son_senkron_zamani`, `raf_etiketi_id`
  - `sayim_duzeltmeleri`: `bolum_id`, `tur`
- **Eklenen koruma tetikleyicileri:**
  - `trg_sayim_islem_gecmisi_degismez` (`BEFORE UPDATE`)
  - `trg_sayim_islem_gecmisi_silinmez`, `trg_sayim_onayli_silinmez`, `trg_sayim_kalem_onayli_silinmez`, `trg_sayim_duzeltme_onayli_silinmez` (`BEFORE DELETE` — onaylanmış sayım kayıtlarının silinmesini engeller; yalnızca katalog geri yükleme sırasında kontrollü izin verir).
- **Eklenen performans indeksleri (`SEMA_SURUMU` 17):**
  - `idx_sayim_karekodlari_okuma`, `idx_sayim_karekodlari_skt`, `idx_sayim_karekodlari_bolum_ilac`, `idx_sayim_barkod_bolum_ilac`, `idx_sayim_kontrol_bolum_durum`, `idx_sayim_gecmis_bolum_islem`, `idx_sayim_bolumleri_sayim_durum`.

---

## 6. Güvenlik ve Yetki İyileştirmeleri

- **Rol ve şube denetimi:** Sayım başlatma, raf iptali/yeniden atama, fark/stok karşılaştırma, günlük rapor, raf eksik listesi, ikinci sayım onayı ve stok tamamlama yalnızca yetkili (`admin`, `eczaci`) rollerle ve aktif şube sınırıyla sınırlandırıldı (`rafSayim.js`, `sayimlar.js`).
- **Kör sayım sızıntı engeli:** Yetkisiz roller (`kasiyer` vb.) için `sayimlar.js`, `ilaclar.js` ve `mobil.js` yanıtlarında beklenen stok, fark adedi ve fark değeri maskelendi.
- **Eşzamanlı onay koruması:** `sayimlar.surum` denetimi ve tek veritabanı işlemiyle aynı stok farkının iki kez yazılması engellendi.
- **Hareket belirsizliği koruması:** Tarama ile sunucuya aktarım arasında satış/iade/mal kabul gerçekleşen satırlar otomatik yeniden sayıma yönlendirilir; mevcut net stok hareketi hesabı korunur.
- **Değiştirilemez işlem geçmişi:** Geri alma, düzeltme, raf iptali ve stok onayı `sayim_islem_gecmisi` tablosuna tetikleyici korumasıyla yazılır.
- **İstemci ve veri gizliliği:** Kamera kareleri kaydedilmez veya sunucuya gönderilmez; seri numaraları ve kişisel veriler günlüğe yazılmaz; karekod içeriği komut/bağlantı olarak çalıştırılmaz; yerel kuyruk şube+hesap+sayım bazında yalıtılır.

---

## 7. Önce / Sonra Performans (Büyük Sayım ve Kamera)

Commit `596db44` (#465) ile büyük sayımlar (5.000–10.000 kutu) ve mobil kamera döngüsü için aşağıdaki iyileştirmeler yapılmıştır:

| Alan | Önce (`#429`) | Sonra (`#465`) |
|---|---|---|
| **Yerel taslak kaydı** | Her kayıtta tüm okuma dizisi baştan kopyalanıp serileştiriliyordu | Artımlı yazma (`artimli: true`): yalnızca yeni eklenen okumalar yazılır |
| **Okuma arama ve özet** | Doğrusal tarama (`O(n)`) ve tekrarlı filtreleme | `O(1)` `okumaBul` dizini ve `WeakMap` tabanlı `satirAramaOnbellegi` |
| **Kamera kare analizi** | Sabit analiz aralığı ve her karede yeni gri tampon ayırma | `uyarlanirAralikHesapla` (90–360 ms arası yavaş/durağan/aktif uyarlama) ve gri tampon yeniden kullanımı |
| **Sunucu sorguları** | Büyük sayımlarda tablo taraması | `SEMA_SURUMU` 17 ile 7 bileşik/kısmi indeks |

### Sentetik Ölçüm Sonuçları (5.000 ve 10.000 Okuma)

*(Aşağıdaki değerler `99 Toplu test` aşamasında `web/tests/raf-sayim-performans.test.js` çalıştırıldıktan sonra doldurulacaktır.)*

| Ölçüt (`web/tests/raf-sayim-performans.test.js`) | Önce (Tam Yazma) | Sonra (Artımlı + Dizinli) | Hedef Eşik |
|---|---:|---:|---:|
| 5.000 okuma toplam süre (ms) | `[ ]` | `[ ]` | Sonra < Önce |
| 5.000 okuma yazılan satır sayısı | `[ ]` | `[ ]` | Artımlı = 5.000 |
| Geri bildirim gecikmesi P95 (ms) | — | `[ ]` | < 5 ms |
| 5.000 okuma heap bellek artışı (MB) | — | `[ ]` | < 120 MB |
| 10.000 okuma raf özeti hesaplama (ms) | — | `[ ]` | < 2.000 ms |
| 10.000 okuma seri arama/filtreleme (ms) | — | `[ ]` | < 500 ms |

> [!WARNING]
> **Sentetik testin iyi çıkması fiziksel kamera başarısı anlamına gelmez.** Gerçek ışık, parlak ambalaj yansıması, odak hızı, iOS kamera pil tüketimi ve ısınma yalnızca gerçek cihazda ölçülebilir.

---

## 8. Yazılan Testler ve Toplu Test Tablosu

*(Test sayıları Hızlı Kip kuralı gereği en sondaki toplu testten sonra doldurulmak üzere boş bırakılmıştır.)*

### Birim ve Entegrasyon Testleri (`node --test`)
- `web/tests/gs1-ayristirma.test.js` (GS1 takvim doğrulaması, 31 Şubat, artık yıl, `00` gün uyumluluğu)
- `web/tests/coklu-karekod-okuma.test.js` (çoklu karekod çözümü ve bozuk kod reddi)
- `web/tests/raf-sayim-cekirdek.test.js` (sayaçlar, yerel depolama hataları, 0/1/199/200/201/401 paket sınırları, kayıp yanıt, eski taslak geçişi)
- `web/tests/raf-sayim.test.js` (sunucu paketli gönderim, tekrar gönderim, ayrı raf kapanışı, tarih/SKT)
- `web/tests/raf-sayim-onay.test.js` (raf teslimi, eksik raf reddi, eşzamanlı stok onayı, kör sayım, yetki, işlem geçmişi)
- `web/tests/raf-sayim-sema.test.js` (`SEMA_SURUMU` 11→18 göç doğrulamaları ve yedek tabloları)
- `web/tests/karekod-menu.test.js` (Karekod menüsü, ilk kullanım/rol, yarım kalan taslak, Raf özeti, Kapanış kontrolü)
- `web/tests/karekod-kamera.test.js` (tam ekran tarama, çerçeve/simge, odak/fener, izin reddi, geri alma, raf etiketi)
- `web/tests/raf-sayim-coklu-cihaz.test.js` (iki telefon uyarısı, canlı takip, kayıp cihaz raf iptali ve yeniden atama)
- `web/tests/raf-etiketi.test.js` (akıllı raf etiketi CRUD, PDF üretimi, `ECZANEM_RAF_ETIKETI=0`)
- `web/tests/raf-sayim-skt-fark.test.js` ve `web/tests/sayim-karsilastir.test.js` (SKT raporu, fark analizi, ikinci sayım)
- `web/tests/ios-acilis.test.js`, `web/tests/mobil-giris.test.js`, `web/tests/mobile-products.test.js`, `web/tests/mobile-queue.test.js` (iOS açılış ölçümü/kurtarma, fiş düğmesi, kuyruk)
- `web/tests/raf-sayim-performans.test.js` (5.000/10.000 okuma, uyarlanır kamera aralığı, sürüm 17 indeks göçü, CSS/CI)
- `web/tests/raf-sayim-ekstralar.test.js` (kapatılabilir 22 ek özellik, yetki, günlük rapor Excel/PDF)

### Uçtan Uca Playwright Testleri (`web/e2e/`)
- `web/e2e/raf-sayim-mobil.spec.js`
- `web/e2e/raf-sayim-web.spec.js`
- `web/e2e/mobil-ios.spec.js` *(yeni, `playwright.config.js` `testMatch` listesine eklendi)*
- `web/e2e/mobil.spec.js`

### Toplu Test Sonuç Özeti *(Toplu test sonrası doldurulacak)*

| Paket / Komut | Geçen | Kalan / Hata | Durum |
|---|---:|---:|---|
| `npx eslint server public/js tests e2e` | `[ ]` | `[ ]` | `[ ]` |
| `npm test` (tüm Node testleri) | `[ ]` | `[ ]` | `[ ]` |
| Playwright E2E (`raf-sayim-*`, `mobil*`) | `[ ]` | `[ ]` | `[ ]` |
| iOS CI (`.github/workflows/ios-compile.yml` — macOS) | `[ ]` | `[ ]` | `[ ]` |

---

## 9. Gerçek Cihazda Denenmesi Gerekenler

Aşağıdaki maddeler bu geliştirme ortamında doğrulanamaz; hiçbiri için "çalışıyor" kabulü yapılmaz, tamamı **gerçek cihazda denenmelidir**:

1. **Fiziksel iPhone 13 Pro ve küçük ekranlı iPhone (SE) kamerası:** 100 test kutuluk canlı stok yazımı kapalı pilot (`docs/KAREKOD-PILOT.md` — yan yana, üst üste, küçük/yakın kod, parlak ambalaj, düşük ışık, farklı açılar, kısmen kapalı/hasarlı kod, tekrar okuma).
2. **Dokunarak odaklama, fener, arka plan/ekran kilidi ve gelen arama:** Gerçek iOS kamerada fenerin açılıp ekrandan çıkınca kapanması, kilitlenince taramanın durup dönüşte aynı raftan devam etmesi.
3. **Pil tüketimi, ısınma ve uzun oturum kararlılığı:** Gerçek rafta 15–30 dakikalık kesintisiz taramada cihaz ısınması ve kare hızı.
4. **Erişilebilirlik ve ekran yerleşimi:** iPhone SE ve iPhone 13 Pro'da büyük yazı boyutu (Dynamic Type), VoiceOver okuma sırası, koyu tema ve yüksek kontrast.
5. **Satış fişi ve turuncu açılış ekranı:** Gerçek iPhone'da fiş açıldığında "Hastaya kullanım notu gönder" düğmesine ilk dokunuş ve gerçek ağda açılış süreleri (`eczamAcilis` evre ölçümleri).
6. **Eczane yerel ağı ve çok telefonlu senaryo:** İki gerçek telefonla aynı anda tarama, Wi-Fi kopması sonrası otomatik senkronizasyon ve bilgisayardan canlı izleme.
7. **iOS Xcode derlemesi, iOS Simülatör ve TestFlight:** Bu makinede macOS/Xcode bulunmadığından `ios-compile.yml` ve TestFlight derlemesi GitHub Actions macOS çalıştırıcısında doğrulanmalıdır.
8. **APNs anlık bildirimleri:** Şimdilik bildirimsiz karar (17 Aralık K1) nedeniyle kapsam dışıdır; ileride gerçek cihaz ve Apple Developer Push profiliyle ayrıca denenmelidir.

---

## 10. Kalan Eksikler ve Mimari Kararlar

- **Toplu test henüz koşulmadı:** Hızlı Kip nedeniyle `eslint`, `npm test` ve Playwright testleri son toplu test görevinde (`99 Toplu test`) çalıştırılacak ve yukarıdaki tablo güncellenecektir.
- **Native iOS Vision / AVFoundation tarayıcı modülü:** Ortak kurallar gereği yeni npm paketi veya yerel Swift kamera tarayıcı modülü **eklenmedi**. Mevcut tarama katmanı `BarcodeDetector` + yerleşik `ZXing` (`web/public/mobil/vendor`) + uyarlanır analiz aralığı ile çalışır.
  - *Karşılaştırma ve sonraki adım planı:* Gerçek cihaz pilotunda (`docs/KAREKOD-PILOT.md`) 1. geçiş okuma oranı veya parlak/küçük DataMatrix başarısı hedefin altında kalırsa, yalnızca o aşamada AVFoundation `AVCaptureMetadataOutput` / Vision `VNDetectBarcodesRequest` tabanlı yerel Capacitor eklentisi ayrı bir görev olarak planlanmalıdır (mevcut `raf-sayim-cekirdek.js` ve sunucu sözleşmesi değişmeden yalnızca tarayıcı kaynağı değiştirilebilir).
- **Karekod P0-2 (İşlem kimliği ve tekillik):** Ayrı bir PR yerine `3f3f543` (P0-5: `sayim_okuma_yanitlari` ile ilk iş sonucunun korunması ve `ayni_okuma`) ve `1749355` (P0-6/7: tekillik ve yetki) içinde kapsandı; toplu testte özellikle katalog dışı kaydın tekrar gönderiminde kabul edilmişe dönmediği senaryosu doğrulanmalıdır.

---

## 11. Sürüm Yükseltme ve Geri Dönüş Planı

### Sürüm Yükseltme
1. Yükseltme öncesinde Eczam veritabanının tam yedeğini alın.
2. Yeni sürüm ilk açılışta `PRAGMA user_version` değerini 11'den **18**'e otomatik yükseltir; mevcut sayım kayıtları ve önceki taslaklar korunur.
3. Önce canlı stok yazımı kapalı pilot (`docs/KAREKOD-PILOT.md`) tamamlanır; tüm ölçütler sıfır hata ile geçmeden canlı stok onaylı sayıma geçilmez.

### Geri Dönüş Planı
- **Telefon ekranında anında geri dönüş (sunucuya dokunmadan):** **Profil → Karekod menüsü** anahtarı kapatılır (`eczam:karekod-menu = false`). Alt sekme eski **Tara** ekranına döner; mevcut taslaklar ve bekleyen gönderim sırası **silinmeden** çalışmaya devam eder.
- **Tekil ek özellik geri dönüşü:** **Karekod → Ayarlar** ekranından ilgili özellik anahtarı kapatılır (`eczam:karekod-tarama`).
- **Akıllı raf etiketi geri dönüşü:** Sunucuda `ECZANEM_RAF_ETIKETI=0` ortam değişkeniyle yalnızca etiket uç noktaları kapatılır.
- **Sunucu sürüm düşürme (son çare):** Yeni tablolar ve `sayim_bolumleri` CHECK kısıtı değiştiği için eski sunucu sürümüne dönülmesi gerekirse yükseltme öncesi alınan veritabanı yedeği geri yüklenmelidir.
