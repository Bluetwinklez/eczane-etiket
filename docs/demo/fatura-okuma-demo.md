# Fatura okuma — 80 saniyelik sentetik demo

Bu bir ekran kaydı senaryosudur; tamamlanmış cihaz testi değildir. Ekranda sürekli
**“SENTETİK DEMO — Gerçek veri değildir”** altyazısı bulunsun. Tüm adlar, belge
numaraları, VKN değerleri, ürünler, fiyatlar ve KDV oranları gösterim için
üretilmiştir; piyasa fiyatı veya resmi vergi bilgisi olarak kullanılamaz.

## Kayıt öncesi hazırlık

1. Yalnız bu çalışma ağacını ve ayrı bir yerel demo oturumunu kullanın. Canlı
   uygulamayı, sunucuları veya `web/data/` içeriğini açmayın. Yeni paket gerekmez.
   `ECZANEM_DB_PATH` tanımlı olmayan ayrı bir PowerShell terminalinde çalıştırın:

   ```powershell
   cd web
   node scripts/demo-veri.js --db ../scratch/eczam-demo-kayit/demo.db
   ```

   Betik mevcut DB yardımcısıyla şemayı kurar; Örnek Eczanesi, iki kurgusal
   tedarikçi, 10 fatura, 3 ürün ve 150 birim bağımsız açılış stoğu üretir. Hasta
   kaydı oluşturmaz. Faturalar elle hazırlanmış örnektir; OCR/YZ çıktısı veya
   stoğa kabul edilmiş fatura gibi sunulmaz. Yeni parola/anahtar tanımlamaz;
   mevcut ilk kurulum hesap ve zorunlu parola değiştirme kuralları geçerlidir.

   Yalnız `scratch/eczam-demo-<ad>/demo.db` kabul edilir. Hedef dizin daha önce
   varsa, boş DB dahil, işlem reddedilir. Yeniden hazırlamak için yeni bir demo
   adı seçin. Ortamda DB yolu varsa işlem reddedilir. Gerçek yol üzerinde
   denemeyin; betik bunu sınamak için gerçek DB açmaz.

2. Oluşan `scratch/eczam-demo-kayit/fatura-demo.html` dosyasını tarayıcıda açın.
   Yalnız belgenin ekran görüntüsünü `fatura-demo.png` olarak aynı demo dizinine
   kaydedin. Bu, yüklemede kullanılacak sentetik fatura fotoğrafıdır; kamera
   kullanılmaz. No **DMO2026000000011**, veritabanındaki 10 faturadan farklıdır.
   Gerçek fotoğraf, kişi adı, telefon, adres, e-posta, IBAN veya hasta bilgisi eklemeyin.

3. Demo uygulamasını yalnız oluşturulan DB ve belge dizinleriyle başlatın.
   Aşağıdaki yolların tamamı bu sentetik oturuma aittir; terminali kapatınca
   ortam ayarları biter. Depodan belge çekme, dış izleme klasörü, otomatik yedek,
   SMS ve kurum bağlantıları yapılandırılmamış temiz bir demo ortamı kullanın.
   Aşağıdaki yalnız yerel başlatma, `.env` yükleyen ve TLS/izleme işleri başlatan
   normal başlatıcıyı kullanmaz; mevcut sertifikalara dokunmaz:

   ```powershell
   $demoDizin = (Resolve-Path ../scratch/eczam-demo-kayit).Path
   $env:ECZANEM_DB_PATH = Join-Path $demoDizin 'demo.db'
   $env:ECZAM_BELGE_DIZINI = Join-Path $demoDizin 'belgeler'
   $env:ECZAM_FATURA_OZGUN_DIZINI = Join-Path $demoDizin 'ozgun'
   $env:ECZAM_FATURA_KUYRUK_DIZINI = Join-Path $demoDizin 'kuyruk'
   $env:ECZAM_GORSEL_KLASORU = Join-Path $demoDizin 'gorseller'
   $env:ECZANEM_OTOMATIK_YEDEK = '0'
   node -e "require('./server/app').listen(3000, '127.0.0.1')"
   ```

   Tarayıcıda yerel 3000 portunu açın. Bu başlatma yalnız masaüstü ekran kaydı
   içindir; mobil kamera/telefon gösterimi için kullanılmaz.

4. Kayıt dışında ilk kurulumu tamamlayın; giriş ekranını, parola alanlarını,
   geliştirici araçlarını ve bağlantı ayarlarını kayda almayın. Yönetici olarak
   **Sistem → Faturaları yapay zekâ ile oku** kartında kalıcı izni kapalı tutun;
   **Yapay zekâ kontrolü → Yalnız emin değilse** seçili olsun. **Faturalar**
   listesinin tarih aralığı 19.12.2026'yı kapsasın. **Okunan alışları doğrulanınca
   stoğa ekle (mal fazlası dahil)** seçimini kapatın; ayrıntıdaki otomatik stok
   seçimini de kapalı tutun.

5. Yerel OCR dosyalarının bu cihazda hazır olduğunu prova edin. Yapay zekâ
   adımı için yalnız önceden yetkilendirilmiş demo bağlantısı kullanın; anahtar
   eklemeyin veya göstermeyin. Bağlantı yoksa ya da maskeleme başarısızsa bu
   adımı **“doğrulanmadı”** olarak gösterin; başarılı sonuç canlandırmayın.
   Gerçek maskeleme önizlemesi arayüzde yoktur: aşağıdaki açıklama kartı bunu
   gösteren uygulama ekranı gibi sunulmaz. Prova sonuçlarını gözle kontrol edin;
   80 saniye montaj süresidir, performans vaadi değildir. Beklemeleri keserken
   **“Bekleme kısaltıldı”** yazın. Kayıt provası da yeni bir demo DB'de yapılmalıdır.

## Çekim akışı (toplam 80 saniye)

| Süre | Ne tıklanır? | Ekranda ne görünür? | Tek cümlelik anlatım |
| --- | --- | --- | --- |
| 00–08 sn | Faturalar → Fotoğraf / PDF yükle; Yapay zekâ ile oku işaretsizken `fatura-demo.png` seçilir. | Sentetik belge taslağı ve sayfa görüntüsü; otomatik stok kapalı. | “Örnek Eczanesi için yalnız sentetik bir fatura fotoğrafı yüklüyorum.” |
| 08–23 sn | Yüklenen fatura açılır → Yerel OCR ile oku. | OCR ilerlemesi, ardından okunan başlık ve ürün satırları; gerçek çıkan sonuç gösterilir. | “Fotoğraftaki metni tarayıcıdaki yerel OCR okuyor; sonuçları belgeyle karşılaştırıyorum.” |
| 23–40 sn | Yeniden oku → düzeltme uyarısında Yeniden oku → Dış hizmete gönderim penceresinde Gönder ve oku. | Belge bazında izin penceresi; ardından gerçek kontrol sonucu veya hata/bağlantı yok uyarısı. Montajda ayrı “Akış açıklaması: kişisel alanlar maskelenir; maskeleme başarısızsa gönderilmez” kartı. | “İzin verdiğimde yapay zekâya maskelenmiş kopya gider; gönderim engellenirse bunu açıkça gösteriyorum.” |
| 40–51 sn | Sistem → Faturaları yapay zekâ ile oku kartındaki depo listesine gidilir. | `0000000000` sentetik VKN'si için Öğrenildi ve 3 karşılaştırma; üstüne “Hazır demo kaydı” altyazısı eklenir. | “Bu öğrenilmiş depo durumu hazır demo verisi; üç gerçek okuma yapılmış olduğu anlamına gelmiyor.” |
| 51–69 sn | Faturalar → yüklenen belgeye dönülür; KDV oranına göre matrah ve KDV alanına kaydırılır. | Ürün kalemleri, toplamlar ve KDV dilimleri belgeyle yan yana karşılaştırılır; fark varsa saklanmaz. | “Matrah, KDV ve ödenecek toplamı fotoğrafla satır satır kontrol ediyorum.” |
| 69–80 sn | Ödeme şekli → Vadeli seçilir, Vade tarihi 18.01.2027 kontrol edilir → Kaydet. | Ödeme şekli ve dayanağı; kayıt sonucu, ödeme veya stok işlemi yapılmadan görünür. | “Ödeme şeklini vadeli olarak kaydediyorum; bu demo bir ödeme gerçekleştirmiyor.” |

Öğrenilmiş depo için güvenli yerel okumada dış çağrı atlanabilir. Bu yüzden
yapay zekâ adımı **Yeniden oku** ile açıkça istenir; tek yüklemeyle deponun
öğrenildiği söylenmez. Hazır öğrenme sayaçları başarı ölçümü değildir. Arayüzde
VKN gösterilir; tedarikçi adı fatura başlığında görülebilir.

Sentetik belgedeki beklenen aritmetik (gerçek OCR sonucu bununla karşılaştırılır):

| KDV oranı | Matrah (TRY) | KDV (TRY) |
| --- | ---: | ---: |
| %0 | 25,00 | 0,00 |
| %10 | 200,00 | 20,00 |
| %20 | 50,00 | 10,00 |
| Toplam | 275,00 | 30,00 |

İskonto **0,00 TRY**, ödenecek toplam **305,00 TRY**. Yalnız örnek hesaplamadır.

## Gösterilmeyen ve doğrulanmayan özellikler

**Medula, İTS, ÖKC, yazıcı, SMS ve gerçek telefon/cihaz bağlantıları doğrulanmadı;
bu kayıtta çalışıyor olarak gösterilmez.** Depodan gerçek fatura çekilmez,
kuruma gönderim, etiket basımı, mesaj veya gerçek ödeme yapılmaz. Yerel OCR,
canlı yapay zekâ ve maskelemenin bu cihazdaki uçtan uca sonucu da kayıt öncesi
prova tamamlanana kadar doğrulanmadı kabul edilir. Sentetik belge kişisel veri
içermediğinden, bu çekim tek başına maskelemenin doğruluğunu kanıtlamaz.
