# 🏥 Eczane İlaç Etiketi ve Hasta Bilgilendirme Sistemi

<div align="center">

[![CI Test Suite](https://github.com/Bluetwinklez/eczane-etiket/actions/workflows/test.yml/badge.svg)](https://github.com/Bluetwinklez/eczane-etiket/actions/workflows/test.yml)
[![Build & Release](https://github.com/Bluetwinklez/eczane-etiket/actions/workflows/release.yml/badge.svg)](https://github.com/Bluetwinklez/eczane-etiket/actions/workflows/release.yml)
[![Sürüm](https://img.shields.io/badge/Sürüm-v1.12.0-blueviolet.svg)](CHANGELOG.md)
[![Python Sürümü](https://img.shields.io/badge/Python-3.11%20%7C%203.12-blue.svg)](https://www.python.org/)
[![Testler](https://img.shields.io/badge/Testler-145%20Geçti%20(%25100)-brightgreen.svg)]()
[![Lisans: MIT](https://img.shields.io/badge/Lisans-MIT-green.svg)](LICENSE)
[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-lightgrey.svg)]()
[![Veri Gizliliği](https://img.shields.io/badge/Veri%20Gizliliği-%25100%20Yerel%20%2F%20Çevrimdışı-emerald.svg)](SECURITY.md)

**Türkiye'deki serbest eczaneler, hastane eczaneleri ve poliklinikler için tasarlanmış Medula otomatik reçete çekimli, klinik güvenlik denetimli, akıllı karekod ayrıştırmalı, A4 hasta kullanım çizelgeli ve %100 çevrimdışı termal etiket basım sistemi.**

[🚀 Özellikler](#-öne-çıkan-özellikler) • [⚡ Hızlı Kurulum](#-hızlı-başlangıç-kurulum) • [🛡️ Klinik Güvenlik](#-1-klinik-güvenlik--mükerrer-doz-koruması-yeni) • [📄 Hasta Çizelgesi](#-2-hasta-ilaç-kullanım-çizelgesi-a4-pdf-yeni) • [🖨️ Yazıcılar](#️-desteklenen-yazıcılar-ve-etiketler) • [⌨️ Kısayollar](#️-klavye-kısayolları) • [⚙️ Admin Paneli](#️-admin-paneli) • [🚀 Dağıtım](#-dağıtım-deployment--paketleme) • [❓ SSS](#-sık-sorulan-sorular-sss)

</div>

## 📦 Bu Depodaki Uygulamalar

Bu depoda birbirinden bağımsız çalışan iki eczane uygulaması bulunur:

| Uygulama | Klasör | Ne işe yarar? | Teknoloji |
|---|---|---|---|
| **Eczane Etiket** (bu sayfa) | [`eczane_etiket/`](eczane_etiket/) | Banko bilgisayarında çalışan masaüstü programı: Medula reçete aktarımı, ilaç etiketi ve hasta kullanım çizelgesi basımı | Python / Tkinter |
| **Eczam Programı (Web)** | [`web/`](web/) | Tarayıcıdan kullanılan eczane yönetim sistemi: POS satış, stok ve parti/SKT (FEFO), karekod okuma, kampanya, iade, veresiye defteri, ilaç etkileşim uyarısı, kasa kapanışı, **muhasebe** (hasılat, gider, alış faturası, kâr, kasa raporu), **İTS / karekod hareket defteri**, **ilaç kartı + ilaç tespit + TİTCK resmî ilaç listesi**, raporlar, çoklu şube ve kullanıcı rolleri | Node.js / Express / SQLite |
| **Eczam Mobil** | [`web/public/mobil/`](web/public/mobil/), [`mobil-uygulama/`](mobil-uygulama/) | Telefon uygulaması (PWA) ve App Store için iOS kabuğu: özet, ürün sorgu, kamerayla barkod okuma, hızlı satış, müşteri/veresiye, mal kabul, muhasebe özeti, bildirimler, Türkçe/İngilizce, çevrimdışı çalışma | Vanilla JS / Capacitor |

Masaüstü programının gösterge paneli artık haftalık kıyas (ciro/etiket), en yoğun saat tahmini, otomatik öngörü cümleleri en çok basılan ilaçlar listesi ve "Dikkat Gerektiren Stoklar" tablosunu (SKT'si geçen, yaklaşan, düşük stok) de gösterir ([ekran görüntüsü](docs/masaustu-gosterge.png)).

## 📸 Ekran Görüntüleri

### Eczam Programı (bilgisayar)

<table>
  <tr>
    <td width="50%"><img src="docs/ekran/web-anasayfa.png" alt="Ana sayfa: günün cirosu, son satışlar, kategori dağılımı" /><br /><sub><b>Ana sayfa (Gösterge)</b>: animasyonlu kartlar, satış takibi, haftanın yıldızı, takvim ve yapılacaklar</sub></td>
    <td width="50%"><img src="docs/ekran/web-satis.png" alt="Satış (POS) ekranı" /><br /><sub><b>Satış (POS)</b>: barkod/isimle arama, hızlı tuşlar, sepet, reçete okuma</sub></td>
  </tr>
  <tr>
    <td><img src="docs/ekran/web-ilaclar.png" alt="İlaçlar ve stok listesi" /><br /><sub><b>İlaçlar</b>: stok, SKT, fiyat ve ürün tipi</sub></td>
    <td><img src="docs/ekran/web-muhasebe.png" alt="Muhasebe özeti" /><br /><sub><b>Muhasebe</b>: hasılat, maliyet, brüt ve net kâr</sub></td>
  </tr>
  <tr>
    <td><img src="docs/ekran/web-siparisler.png" alt="Siparişler ve akıllı sipariş önerisi" /><br /><sub><b>Siparişler</b>: akıllı ve mevsimsel öneri, depoya CSV/e-posta</sub></td>
    <td><img src="docs/ekran/web-raporlar.png" alt="Raporlar" /><br /><sub><b>Raporlar</b>: satış, en çok satanlar, kâr-zarar, CSV/PDF</sub></td>
  </tr>
</table>

### Eczane Etiket (masaüstü programı)

<table>
  <tr>
    <td width="50%"><img src="docs/screenshot-hizli-etiket.png" alt="Eczane Etiket hızlı etiket ekranı" /><br /><sub><b>Hızlı etiket</b>: reçeteden ilaç etiketi ve kullanım çizelgesi</sub></td>
    <td width="50%"><img src="docs/masaustu-gosterge.png" alt="Masaüstü gösterge paneli" /><br /><sub><b>Gösterge paneli</b>: haftalık kıyas, yoğun saat, dikkat gerektiren stoklar</sub></td>
  </tr>
</table>

### Eczam Mobil (telefon)

<table>
  <tr>
    <td align="center"><img src="docs/magaza/1-ozet.png" alt="Eczane özeti" width="150" /><br /><sub>Özet</sub></td>
    <td align="center"><img src="docs/magaza/2-satis.png" alt="Satış grafiği" width="150" /><br /><sub>Satışlar</sub></td>
    <td align="center"><img src="docs/magaza/3-urunler.png" alt="Ürün listesi" width="150" /><br /><sub>Ürünler</sub></td>
    <td align="center"><img src="docs/magaza/4-urun-karti.png" alt="Ürün kartı" width="150" /><br /><sub>Ürün kartı</sub></td>
    <td align="center"><img src="docs/magaza/5-tara-sonuc.png" alt="Barkod okuma sonucu" width="150" /><br /><sub>Barkod okuma</sub></td>
    <td align="center"><img src="docs/magaza/6-bildirim.png" alt="Bildirimler" width="150" /><br /><sub>Bildirimler</sub></td>
  </tr>
</table>

Ekran görüntülerindeki veriler örnek (demo) verilerdir.

Web uygulamasını Windows bilgisayara tek komutla kurmak için: **[Eczam Programını Bilgisayara Kurma](#-eczam-programını-bilgisayara-kurma-windows)**. Özellikler ve geliştirici kurulumu: **[web/README.md](web/README.md)**. Bu sayfanın geri kalanı masaüstü Eczane Etiket uygulamasını anlatır.

---

> [!TIP]
> **Veriler varsayılan olarak yerelde kalır:** Eczane Etiket masaüstü programı internet, harici API veya bulut aboneliği olmadan çalışır; hasta, reçete ve stok verileri banko bilgisayarının yerel diskinde saklanır. Eczam programı da verileri eczanedeki kendi sunucusunda tutar. Aşağıdaki **isteğe bağlı** özellikler yönetici açarsa veri dışarı gönderir:

| Özellik (varsayılan: kapalı) | Nereye gider | Ne gider |
|---|---|---|
| Eczam Asistan (yapay zeka) — yönetici web panelinde (Sistem → Yapay Zeka Bağlantısı) anahtar girince | Seçilen sağlayıcı: Anthropic (Claude API) ya da OpenAI (ChatGPT API) | Kullanıcının yazdığı soru ve yanıt için gereken ürün, stok, satış özetleri. Müşteri/hasta kişisel verisi (ad, telefon, TC, reçete) araçlara eklenmez; kullanıcı soruya kendisi yazarsa gider. |
| E-posta gönderimi (sipariş, hatırlatma, gün sonu) — SMTP ayarlanınca | Seçilen e-posta sunucusu | İlgili e-postanın içeriği (sipariş listesi, hatırlatma metni, gün sonu özeti) |
| Bulut yedeği — eşitleme klasörü seçilince | OneDrive / Google Drive / Dropbox klasörü | Tüm veritabanının şifreli yedeği |
| Demo sunucusu (`eczam-demo.onrender.com`) | Render | Yalnızca örnek (sahte) veriler |

Bu tablo teknik bir özettir, hukuki görüş değildir; KVKK yükümlülükleri için eczanenizin veri sorumlusu değerlendirmesini esas alın.

---

<div align="center">
  <img src="docs/screenshot-hizli-etiket.png" alt="Eczane İlaç Etiketi v1.7.0 Arayüz Önizlemesi" width="880" style="border-radius: 8px; box-shadow: 0 4px 24px rgba(0,0,0,0.18);"/>
</div>

---

## 💻 Eczam Programını Bilgisayara Kurma (Windows)

Eczam web programı bilgisayarınızda çalışır; tarayıcıdan ve aynı ağdaki telefondan (Eczam Mobil) kullanılır. Veriler yalnızca bu bilgisayarda tutulur.

### Kurulum sihirbazı (Windows deneme paketi)

**Yeni sihirbaz Windows otomasyonunda test edildi, ancak son kararlı sürüme henüz eklenmedi.** Son sürümdeki `EczaneEtiket.exe` yalnızca etiket uygulamasıdır; Eczam panelini kurmaz. Kararlı bir kurulum istiyorsanız aşağıdaki PowerShell yöntemini kullanın.

Denemek isteyenler GitHub’a giriş yaparak [doğrulanmış Windows çalıştırmasındaki](https://github.com/Bluetwinklez/eczane-etiket/actions/runs/48006783897) **Eczam-Kurulum** test paketini görebilir. Bu bir CI çıktısıdır; kararlı sürüm değildir. Gerçek eczane verisi yerine ayrı bir deneme ortamı kullanın.

- İnternet, Node.js, Python ya da Git gerekmez. Yönetici yetkisi istemez.
- Sihirbaz hangi programların kurulacağını, masaüstü kısayollarını ve sunucunun bilgisayar açılınca başlamasını sorar.
- Daha önce kurduysanız üzerine kurun: veritabanı (`web\data`), yedekler ve ayarlar (`web\.env`) korunur.
- Eski yöntemle (aşağıdaki PowerShell betiği) kurulmuş bir Eczam varsa sihirbaz verilerinizi yeni kuruluma taşımayı önerir; eski klasörü silmez.
- Kaldırırken verileriniz size sorulmadan silinmez.
- Kararlı sihirbaz güncellemeleri [Sürümler sayfasında](https://github.com/Bluetwinklez/eczane-etiket/releases/latest) daha yeni bir sürümün yanında hem `Eczam-Kurulum.exe` hem de `Eczam-Kurulum.exe.sha256` yayımlandığında görünür.
- Paket dijital olarak imzalı değildir. Çalıştırmadan önce indirilen EXE’nin SHA-256 özetini onunla sunulan `.sha256` dosyasıyla doğrulayın.

Kurulum dosyası her derlemede GitHub'ın Windows makinesinde gerçekten kurulup denenir (kurulum, sunucunun açılması, üzerine kurulum, kaldırma, veri taşıma). Kendiniz derlemek için: `kurulum\sihirbaz\paket-hazirla.ps1`, ardından Inno Setup ile `kurulum\sihirbaz\eczam.iss`.

### PowerShell betiğiyle kurulum (geliştiriciler için)

**Kurulum (bir kez):** Başlat menüsünde **PowerShell** açın, aşağıdaki iki satırı yapıştırıp Enter'a basın:

```powershell
irm https://raw.githubusercontent.com/Bluetwinklez/eczane-etiket/main/kurulum/eczam-kur.ps1 -OutFile $env:TEMP\eczam-kur.ps1
powershell -ExecutionPolicy Bypass -File $env:TEMP\eczam-kur.ps1
```

Betik şunları yapar: Node.js ve Git yoksa kurar (winget ile), programı `Kullanıcı klasörü\Eczam` altına indirir, gerekli paketleri kurar, masaüstüne **Eczam** ve **Eczam Güncelle** kısayollarını koyar ve bilgisayar açılınca sunucunun arka planda başlamasını ayarlar. İlk açılışta Windows Güvenlik Duvarı izin sorarsa **İzin ver** deyin (telefondan bağlanmak için gerekir). Varsayılan giriş: `admin / admin123` (ilk girişte şifre değiştirilir). Varsayılan şifreyle ilk giriş yalnızca sunucunun kurulu olduğu bilgisayardan yapılabilir; telefondan bağlanmadan önce şifreyi o bilgisayarda değiştirin.

| Kısayol / dosya | Ne yapar |
|---|---|
| **Eczam** (masaüstü) | Sunucu kapalıysa başlatır ve programı tarayıcıda açar (`http://localhost:3000`) |
| **Eczam Güncelle** (masaüstü) | Sunucuyu durdurur, veritabanını `web\data\yedekler` altına yedekler, son sürümü indirir, paketleri günceller ve programı yeniden açar |
| `kurulum\eczam-durdur.bat` | Sunucuyu durdurur |
| `kurulum\eczam-yonetici-sifre.bat` | Şifresini unutan yöneticiye tek kullanımlık şifre verir |
| `web\data\sunucu.log`, `web\data\hatalar.log` | Sunucu çıktısı ve hata günlüğü |

**Güncelleme:** Eczam yeni sürümü açılışta ve 6 saatte bir kendisi denetler. Yeni sürüm varsa yönetici ve eczacı üst menüde **Yeni sürüm** düğmesini görür; düğme sürüm numarasını, boyutu ve "Neler yeni" notlarını gösterir. **Sistem Durumu > Güncelleme** bölümünde kurulu ve son sürüm, son kontrol zamanı, son hata ve güncelleme geçmişi bulunur. Güncelleme veritabanınıza dokunmaz.

- *Tek tıkla (önerilen):* Yönetici **Şimdi güncelle** düğmesine basar. Program önce veritabanının doğrulanmış yedeğini alır. Kurulum sihirbazıyla kurulduysa `Eczam-Kurulum.exe` dosyasını yalnızca resmi sürüm sayfasından indirir, `.sha256` özetiyle karşılaştırır (tutmazsa kurmaz) ve sessizce kurar. Betikle (git) kurulduysa **Eczam Güncelle** adımlarını arka planda çalıştırır. Eczam birkaç dakika kapanır, kendiliğinden açılır ve "Bu sürümde ne değişti" penceresi görünür. Eski sürüme geri dönülmez. Telefondan güncelleme başlatılamaz; telefon yalnızca "Eczam güncellendi" bilgisini gösterir.
- *Elle, betikle (git) kurulduysa:* **Eczam Güncelle** kısayoluna çift tıklayın; yedek alır, son sürümü indirir ve kurar.
- *Elle, kurulum sihirbazıyla kurulduysa:* (1) sürüm sayfasından `Eczam-Kurulum.exe` ve `.sha256` dosyasını indirin; (2) dosyanın SHA-256 değerini `.sha256` dosyasındakiyle karşılaştırın (`certutil -hashfile Eczam-Kurulum.exe SHA256`), uyuşmuyorsa çalıştırmayın; (3) `Eczam-Kurulum.exe` dosyasını çalıştırın, eski kurulumun üzerine kurulur; veritabanınız, yedekleriniz ve ayarlarınız korunur.

**Hata olursa:** Programda **Destek / Hata Bildir** sayfasını açın, ne olduğunu kısaca yazıp **Raporu kopyala**'ya basın ve metni destek sohbetine yapıştırın. Rapor sürüm bilgisini ve son hataları içerir; şifre ve müşteri bilgisi eklenmez. Program hiç açılmıyorsa `web\data\sunucu.log` dosyasının son satırlarını gönderin.

**Yönetici şifresini unuttuysa:** Başka bir yönetici varsa şifreyi **Kullanıcılar** sayfasından o sıfırlar. Tek yönetici sizseniz Eczam sunucusunun kurulu olduğu bilgisayarda şunları yapın (Eczam açık kalabilir):

1. Kurulum klasöründeki `kurulum\eczam-yonetici-sifre.bat` dosyasına çift tıklayın. Kurulum sihirbazıyla kurduysanız Başlat menüsünde **Eczam > Yönetici Şifresini Sıfırla** kısayolu da vardır.
2. Yönetici kullanıcı adınızı yazıp Enter'a basın (ilk kurulumda `admin`).
3. Ekrana yazılan tek kullanımlık şifreyle Eczam'a girin. Program hemen yeni bir şifre belirlemenizi ister. Pencereyi kapatınca bu şifre bir daha gösterilmez; kaçırırsanız dosyayı yeniden çalıştırın.

O yöneticinin açık oturumları kapanır, eşleşmiş telefonu yeniden onay ister ve işlem **İşlem Kaydı** sayfasına yazılır; şifrenin kendisi hiçbir yere yazılmaz. İki adımlı doğrulama açıksa girişte doğrulama kodu ya da yedek kod yine gerekir. Çok yanlış denemeden dolayı giriş kilitlendiyse 15 dakika bekleyin. Bu yol yalnız yöneticiler içindir ve ağdan ya da telefondan kullanılamaz. Bilgisayara oturum açabilen kişi bu dosyayı çalıştırabilir; bu yüzden Windows oturumunuzu şifreyle koruyun.

**Telefondan bağlanma:** Bilgisayarın yerel IP adresini öğrenin (`ipconfig` → IPv4) ve telefon aynı Wi-Fi'deyken tarayıcıda `https://192.168.1.20:3443/mobil` gibi açın (IP'yi kendi adresinizle değiştirin; önce *Sistem Durumu → Güvenli bağlantı* kartındaki eczane sertifikasını telefona kurun). iPhone uygulamasında da sunucu adresi olarak `http://192.168.1.20:3000` girilir.

---

## ⚡ Hızlı Başlangıç (Kurulum)

Uygulamayı çalıştırmak için ihtiyacınıza uygun 3 pratik yöntemden birini tercih edebilirsiniz:

### Seçenek 1: Tek Tıkla Başlatma (Önerilen — Windows)

1. Bu depoyu indirin: Sayfanın sağ üstündeki yeşil **"Code"** butonuna basıp **"Download ZIP"** seçeneğini seçin ya da [GitHub Releases](https://github.com/Bluetwinklez/eczane-etiket/releases) sayfasından son sürümü indirin.
2. Arşivi masaüstünüze veya dilediğiniz bir klasöre çıkartın.
3. Klasör içindeki **`baslat.bat`** dosyasına çift tıklayın.
   - *Bilgisayarda Python yoksa `baslat.bat` onu kendisi kurar (yönetici yetkisi gerekmez; indirilen kurucunun özeti ve dijital imzası doğrulanır). Sanal ortam ve kütüphaneler de ilk çalıştırmada otomatik kurulur; ilk açılış internet hızına göre birkaç dakika sürebilir.*

---

### Seçenek 2: Kurulumsuz Bağımsız `.exe` (Taşınabilir USB Sürüm)

Python kurulu olmayan banko veya kasa bilgisayarlarında tek bir taşınabilir `.exe` dosyasıyla doğrudan çalıştırabilirsiniz:

1. [GitHub Releases](https://github.com/Bluetwinklez/eczane-etiket/releases) sayfasından en güncel **`EczaneEtiket.exe`** dosyasını indirin.
2. Dosyayı USB belleğe veya masaüstünüze kopyalayıp çift tıklayarak doğrudan çalıştırın.
3. Kendiniz derlemek isterseniz:
   ```bat
   pip install -r requirements.txt -r requirements-dev.txt
   pyinstaller --clean -y eczane_etiket.spec
   ```
   Derleme tamamlandığında `dist\EczaneEtiket.exe` hazır olacaktır.

---

### Seçenek 3: Komut Satırı ile Kurulum (Geliştiriciler & İleri Düzey)

```bash
# 1. Projeyi klonlayın ve klasöre girin
git clone https://github.com/Bluetwinklez/eczane-etiket.git
cd eczane-etiket

# 2. Sanal ortamı oluşturun ve aktif edin (Windows)
python -m venv .venv
.venv\Scripts\activate

# Linux / macOS için:
# python3 -m venv .venv && source .venv/bin/activate

# 3. Kütüphaneleri yükleyin
pip install -r requirements.txt

# 4. Programı başlatın
python run_app.py
```

---

## 🌟 Öne Çıkan Özellikler

### 🛡️ 1. Klinik Güvenlik & Mükerrer Doz Koruması *(YENİ v1.7.0)*
Eczane bankosunda hasta güvenliğini en üst düzeye çıkaran otomatik klinik çapraz denetim motoru:
- **Mükerrer Parasetamol Uyarısı:** Reçetede veya sepette birden fazla parasetamol içeren ilaç (örneğin `PAROL` + `A-FERİN` veya `CALPOL` + `TYLOL`) olduğunda günlük maksimum 4000 mg hepatotoksisite sınırına karşı anında uyarır.
- **Çift NSAİİ Riski:** İki farklı steroid olmayan antiinflamatuar analjezik (örneğin `MAJEZİK` + `APRANAX` veya `ARVELES` + `VOLTAREN`) girildiğinde mide kanaması ve akut böbrek yükü riskini bildirir.
- **Kan Sulandırıcı + NSAİİ Ciddi Etkileşimi:** `CORASPIN`, `PLAVIX`, `ELIQUIS` gibi antiagregan/antikoagülan ilaçlarla NSAİİ ağrı kesiciler birlikte yazıldığında gastrointestinal kanama riskine karşı hekim onayı uyarısı verir.
- **Çift Antibiyotik:** Birden fazla sistemik antibiyotik kullanımında hekim yönlendirmesini teyit eder.
- **Çift Mide Koruyucu (PPI):** Gereksiz mükerrer proton pompa inhibitörü kullanımını tespit eder.
- **Çift Antihistaminik:** İki farklı alerji ilacının oluşturabileceği aşırı sedasyon ve uyku riskini vurgular.
- *Uyarılar formun hemen üstünde dikkat çekici renkli klinik uyarı bandında anında görüntülenir.*

---

### 📄 2. Hasta İlaç Kullanım Çizelgesi (A4 PDF) *(YENİ v1.7.0)*
Özellikle çoklu ilaç (polifarmasi) kullanan, yaşlı veya refakatçisi olan hastalar için tek tıkla üretilen profesyonel A4 ebadında ilaç takvimi (`📄 Hasta Çizelgesi (A4)`):
- Eczane başlığı, iletişim bilgisi ve hasta adına özel kart.
- **Renkli Doz Matrisi:** Her ilacın Sabah, Öğle, Akşam ve Gece alım dozları net simgelerle tablolaştırılır.
- **Açlık/Tokluk ve Besin Kuralları:** Yemek ilişkisi ve özel prospektüs uyarıları satır satır işlenir.
- **Kullanım Amacı ve SGK Tekrar Tarihi:** Hastanın ilacı ne için aldığı ve kutunun ne zaman biteceği açıkça belirtilir.
- **Alt Bilgilendirme Notları:** "İlaçlarınızı oda sıcaklığında saklayınız", "Doktorunuza danışmadan dozu değiştirmeyiniz" gibi evrensel eczacılık hatırlatmaları içerir.

---

### 🏷️ 3. 2D DataMatrix (GS1 İTS Karekod) Akıllı Ayrıştırma *(YENİ v1.7.0)*
Optik barkod okuyucuyla kutu üzerindeki karekod okutulduğunda:
- **GS1 AI 01:** 14 haneli GTIN ayıklanarak ilaç adı ve form otomatik bulunur.
- **GS1 AI 21:** Kutuya özel Seri Numarası (SN) okunur.
- **GS1 AI 17:** Son Kullanma Tarihi (YYMMDD) otomatik olarak `GG.AA.YYYY` formatına çevrilir ve formdaki "SKT" kutucuğuna aktarılır.
- **GS1 AI 10:** Parti No (Lot No) ayıklanarak etikete basılmak üzere forma işlenir.
- Karekod okuyucu klavye wedge modunda (Group Separator olmadan) çalışsa bile gelişmiş regex motoru tüm alanları hatasız ayırır.

---

### 👤 4. Hasta Geçmişi & Akıllı Otomatik Tamamlama *(YENİ v1.7.0)*
- Hasta adı alanına yazmaya başlandığında sistemde daha önce işlem yapılmış son 50 hasta anında önerilir.
- Hasta seçildiğinde geçmişte basılan etiketleri listelenir; sürekli ilaç kullanan kronik hastaların işlemleri saniyeler içinde tamamlanır.

---

### 🔔 5. POS Kasa Sesli Geri Bildirim Sistemi *(YENİ v1.7.0)*
- Karekod/barkod okutulduğunda ve etiket başarıyla basıldığında POS terminallerindeki onay "bip" sesi çalar.
- Klinik güvenlik uyarısı veya etkileşim tespit edildiğinde personeli uyaran özel sesli ikaz devreye girer.

---

### 🎨 6. 3 Farklı Modern Medikal Tema Motoru (Kalıcı Tercih)
- **☀️ Gündüz (Ferah Medikal):** Gün ışığında gözü yormayan modern slate ve açık mavi tonlar (`#f1f5f9`).
- **🌙 Gece Nöbeti (Dark Mode):** Nöbetçi eczanelerde loş ışıkta ekran parlamasını önleyen yüksek kontrastlı koyu tema (`#0b1329`, `#152238`).
- **🌿 Eczane Yeşili (Geleneksel Sağlık):** Eczacılık kültürünün klasik medikal yeşil tonları (`#065f46`, `#10b981`).
- Seçilen tema eczane profilinize otomatik kaydedilir; program her açıldığında kaldığı temayla başlar.

---

### 📅 7. Akıllı Ambalaj Ayrıştırma & SGK Kutu Bitiş Asistanı
- İlaç adı seçildiğinde (`AUGMENTIN 1000MG 14 TABLET`, `PAROL 500MG 20 TABLET` vb.) kutu içeriği derişimlerden bağımsız olarak otomatik ayrıştırılır.
- Günlük dozaj (`2x1`, `3x1` vb.) girildiği anda ilacın biteceği ve SGK'dan tekrar temin edilebileceği tarih hesaplanır.
- Etiket üzerine `Tekrar: GG.AA.YYYY` notu basılabilir; Admin paneli geçmişinde ve CSV raporlarında ayrı sütun olarak listelenir.

---

### ⚡ 8. Medula'dan Otomatik Reçete Çekme & Canlı Dinleyici (YENİ v1.9.0)
Eczacının reçetedeki ilaçları tek tek elle seçmesine gerek bırakmayan çift kanallı otomatik aktarım:
- **Akıllı Pano Canlı İzleyici:** Medula reçete sayfasındayken reçeteyi kopyalamanız (Ctrl+C) yeterlidir. Program metni arka planda otomatik olarak tanır, hasta adı ve ilaçları sırayla toplu listeye yükler.
- **Otomatik Yazdırma Onayı:** Reçete çekildiği an ekrana *"Medula Reçetesi Yazdırılsın mı?"* sorusu gelir. Enter veya Evet ile tüm etiketler doğrudan yazıcıya gönderilir.
- **Tarayıcı 1-Tık Butonu (Bookmarklet & Tampermonkey):** Chrome/Edge yer imlerine eklenen tek bir butonla veya sayfadaki yüzen *"🏷️ Etiket Yazdır"* butonuyla Medula web sayfasından yerel programa doğrudan veri iletilir.
  Güncellemeden sonra masaüstü programındaki **Yer İmi Kodunu Kopyala** veya **Tampermonkey Kodu** ile tarayıcıdaki eski kopyayı yenileyin. Kopyalanan kod bu eczane profiline özel eşleştirme anahtarını içerir. Yalnızca kendi Medula tarayıcınıza kurun. Aktarım HTTPS Medula sayfasında çalışır.
- **Sade & Net Etiket Baskısı:** Etikette gereksiz barkod ve kafa karıştırıcı sabah/öğle tablo kalabalığı tamamen elenmiştir. Altbilgide sadece eczanenizin resmi adı ve iletişim telefonu şık bir şekilde basılır.

---

### 👶 9. Pediatrik / Çocuk Şurup ve Damla Modu
- **`👶 Pediatrik Mod`** butonuna basıldığında arayüz sıvı ve süspansiyon ilaç kalıplarına geçer:
  - `1 Ölçek (5 ml)`, `Yarım Ölçek (2.5 ml)`, `2 Ölçek (10 ml)`, `10 Damla`, `15 Damla` ve pediatrik ateş/ağrı kalıpları tek tıkla yüklenir.

---

### ⚠️ 10. Genişletilmiş Tıbbi Uyarı Çipleri (8 Seçenek, 2 Satır)
- Eczane etiketlerinde en çok kullanılan tıbbi güvenlik uyarıları 2 satırlı butonlarla tek tıkla etikete eklenir:
  - `⚠️ Çalkalayınız`, `🚗 Uyku Yapabilir`, `🥛 Sütle Almayınız`, `💧 Bol Su İle`
  - `⏳ Kutuyu Bitiriniz`, `☀️ Işıktan Koruyunuz`, `🧊 Buzdolabında (2-8°C)` (Soğuk Zincir), `⏱️ Açıldıktan Sonra 15 Gün` (Kullanım Ömrü)
- Termal ve A4 baskıda özel kırmızı vurgulu uyarı bandı olarak basılır.

---

### 🍎 11. Besin & İlaç Etkileşim Asistanı
- Sık karşılaşılan klinik besin etkileşimlerini (`Süt Ürünleri`, `Greyfurt`, `Çay / Kahve / Demir`, `Alkol Yasağı`, `Aç Karnına`) tek tıkla prospektüs ve kullanım notuna ekler.

---

### 🖨️ 12. Doğrudan Sistem Yazıcısı Seçimi & Hatırlama
- Windows ve Linux/macOS sisteminde kurulu yazıcıları otomatik keşfeder (`Xprinter`, `Argox`, `Zebra`, `Bixolon`, vb.).
- Varsayılan Windows yazıcısını değiştirmeden doğrudan etiket yazıcısına baskı gönderebilirsiniz.
- Seçilen yazıcı profilinize kaydedilir, program her açıldığında otomatik seçili gelir.

---

### 📋 13. Medula / e-Reçete Hızlı Yapıştır & Toplu Basım Modu
- Medula ekranından kopyalanan reçete metni **"Hızlı Yapıştır"** penceresine yapıştırıldığında:
  - Hasta adı ve tanı üstverileri otomatik ayıklanıp forma aktarılır.
  - Reçetedeki tüm ilaçlar satır satır ayrıştırılır; ambalaj adedi, doz çizelgesi ve SGK kutu bitiş tarihi otomatik üretilerek toplu listeye eklenir.
- `Ctrl+P` ile reçetedeki tüm etiketler tek seferde art arda yazıcıya basılır.

---

### 🧪 14. Majistral (Yapma İlaç) Modu & 1D Barkod (Code128) Basımı
- Laboratuvarda hazırlanan yapma ilaçlar için tek tıkla `🧪 Majistral` butonu:
  - 30 günlük SKT tarihini otomatik atar.
  - "Haricen Kullanılır - Doktor Önerisiyle" ibaresini ve saklama koşullarını doldurur.
- İsteğe bağlı olarak etiket altına taranabilir Code128 barkod basılabilir.

---

## 🖨️ Desteklenen Yazıcılar ve Etiketler

### Etiket Şablonları

| Şablon Kodu | Boyut | Kullanım Alanı |
|---|---|---|
| `thermal_50x30` | **50 x 30 mm** | En yaygın standart eczane rulo etiketi (Zebra, Argox, Xprinter) |
| `thermal_60x40` | **60 x 40 mm** | Geniş açıklama, dozaj tablosu ve lot/skt içeren termal etiket |
| `thermal_80x50` | **80 x 50 mm** | Büyük boy detaylı prospektüslü termal etiket |
| `a4_grid_6` | **A4 Sayfa** | Standart lazer/mürekkep yazıcılar için 6'lı ızgara baskı (isteğe bağlı QR kodlu) |
| `a4_schedule` | **A4 Sayfa** | Polifarmasi ve kronik hastalar için tam sayfa **Hasta İlaç Kullanım Çizelgesi** |

### Test Edilen ve Onaylanan Yazıcı Modelleri
- **Xprinter:** XP-365B, XP-370B, XP-420B, XP-235B
- **Argox:** OS-214 Plus, CP-2140, iX4-250
- **Zebra:** ZD220, ZD230, GK420t, GX430t
- **Bixolon:** SLP-TX400, SLP-DX220
- **Brother:** QL-700, QL-800, QL-1110NWB
- **TSC:** TE200, DA210, TDP-225
- **Standart Yazıcılar:** HP LaserJet, Canon, Epson vb. tüm A4 lazer/mürekkep yazıcılar

> [!TIP]
> **Yazıcı Hizalama İpucu:** Etiket baskısında kayma yaşamamak için Windows Denetim Masası / Yazıcı Özellikleri altından etiket boyutunuzu (örneğin 50x30 mm) tanımlayın ve arayüzdeki **"🧪 Test Baskısı"** butonuyla test edin.

---

## ⌨️ Klavye Kısayolları

Eczanede fare kullanmadan hızlı çalışabilmeniz için optimize edilmiş klavye kısayolları:

| Kısayol | İşlev |
|---|---|
| `Ctrl + P` | Etiketi doğrudan seçili yazıcıya gönder |
| `Ctrl + S` | Etiketi PDF dosyası olarak kaydet |
| `Ctrl + Enter` | Toplu etiket listesine ekle (Toplu Modda) |
| `Esc` veya `Ctrl + N` | Formdaki tüm alanları temizle ve yeni etikete hazırla |
| `F2` | İmleci doğrudan Barkod Oku kutusuna odakla |
| `F3` | İmleci doğrudan İlaç Adı arama kutusuna odakla |
| `Tab` / `Shift + Tab` | Metin kutuları arasında doğal geçiş yap |

---

## ⚙️ Admin Paneli

Üst barda yer alan **⚙️ Admin** butonu ile açılan yönetim panelinde eczanenin tüm yönetimsel işleri toplanmıştır (isteğe bağlı SHA-256 PIN kilidi eklenebilir):

- **🏥 Eczane Profilleri:** Eczane adı, telefon, şube, varsayılan etiket boyutu, tercih edilen tema ve varsayılan yazıcı yönetimi.
- **💊 İlaç Listesi:** İlaç arama, yeni ilaç tanımlama, çift tıklamayla düzenleme, CSV/Excel'den toplu içe aktarma (67+ hazır tohum ilaç).
- **📦 Stok & SKT Takibi:** Son kullanma tarihi yaklaşanlar, süresi geçenler ve kritik stok eşiği uyarıları.
- **🕒 Geçmiş & Raporlar:** Yazdırılan tüm etiketler, hasta adına veya tarih aralığına göre arama, SGK Bitiş sütunu ve Excel/CSV dışa aktarım.
- **📊 İstatistikler:** En çok basılan ilaçlar, personel aktivitesi ve son 7 günlük basım grafiği.
- **⚡ Talimat Şablonları:** Forma göre hızlı dozaj butonlarını kendi eczanenizin alışkanlıklarına göre düzenleme.
- **💾 Yedekleme:** Tüm eczane kayıtlarını tek tıkla `.zip` arşivine yedekleme ve geri yükleme.

---

## 📁 Proje Dizin Yapısı

```
eczane-etiket/
├── .github/
│   ├── workflows/
│   │   ├── test.yml            # Çoklu platform (Windows/Ubuntu) CI test motoru
│   │   └── release.yml         # Otomatik Windows .exe derleme ve GitHub Releases iş akışı
│   ├── ISSUE_TEMPLATE/         # Hata bildirimi ve özellik önerisi şablonları
│   └── PULL_REQUEST_TEMPLATE.md# Katkı ve PR şablonu
├── docs/
│   └── screenshot-hizli-etiket.png # v1.7.0 arayüz ekran görüntüsü
├── baslat.bat                  # Windows tek tıkla ortam kurma ve başlatma betiği
├── run_app.py                  # Uygulama giriş noktası
├── pyproject.toml              # Standart Python paketleme ve araç yapılandırması
├── eczane_etiket.spec          # PyInstaller tek dosya .exe derleme yapılandırması
├── requirements.txt            # Temel kütüphane bağımlılıkları
├── requirements-dev.txt        # Test ve derleme araçları bağımlılıkları
├── CONTRIBUTING.md             # Katkıda bulunma rehberi
├── SECURITY.md                 # Güvenlik ve yerel veri gizliliği politikası
├── CHANGELOG.md                # Sürüm değişiklik günlüğü
├── LICENSE                     # MIT Açık Kaynak Lisansı
├── eczane_etiket/
│   ├── __init__.py             # Sürüm ve paket tanımı (v1.7.0)
│   ├── main.py                 # Modern Tkinter Hızlı Etiket ana ekranı & klinik kontroller
│   ├── theme.py                # 3 temalı (Gündüz, Gece, Yeşil) görsel motor
│   ├── admin_panel.py          # Eczane yönetim paneli (Profiller, İlaçlar, Stok, vb.)
│   ├── data.py                 # İlaç DB, klinik güvenlik sınıfları, GS1 2D karekod ayrıştırıcı
│   ├── label_pdf.py            # Termal, A4 ızgara ve A4 Hasta Çizelgesi PDF motoru
│   ├── prescription_parser.py  # Reçete metni ve hasta bilgisi ayrıştırıcı
│   ├── history.py              # Etiket geçmişi, hasta autocomplete ve CSV raporlama
│   ├── stock.py                # Stok ve SKT takip sistemi
│   ├── profiles.py             # Eczane profilleri ve PIN güvenliği
│   ├── staff.py                # Eczane personel listesi
│   ├── stats.py                # Etiket istatistikleri
│   ├── backup.py               # .zip arşivleme ve geri yükleme
│   ├── paths.py                # Yerel veri yolu yapılandırması
│   ├── fonts/                  # Gömülü Türkçe DejaVu Sans fontları
│   └── icons/                  # Uygulama simgeleri (.ico, .png)
└── tests/                      # 88 adet otomatik birim ve entegrasyon testi (%100 Başarı)
    ├── conftest.py             # Test ortamı ve Tcl/Tk konfigürasyonu
    ├── test_data.py            # Veritabanı ve ambalaj ayrıştırma testleri
    ├── test_drug_import.py     # İlaç içe aktarma testleri
    ├── test_history.py         # Geçmiş ve CSV testleri
    ├── test_label_pdf.py       # PDF üretimi ve şablon testleri
    ├── test_main_workflow.py   # Ana arayüz, toplu mod ve kısayol testleri
    ├── test_patient_schedule.py# Hasta İlaç Kullanım Çizelgesi A4 testleri
    ├── test_prescription_parser.py # Medula reçete ayrıştırma testleri
    ├── test_profiles.py        # Profil ve tema/yazıcı kalıcılığı testleri
    ├── test_safety.py          # Klinik güvenlik ve 2D DataMatrix testleri
    ├── test_stats.py           # İstatistik hesaplama testleri
    ├── test_stock.py           # Stok ve SKT testleri
    ├── test_theme.py           # Renk paleti ve tema testleri
    └── test_version.py         # Sürüm tutarlılığı testi
```

---

## 🚀 Dağıtım (Deployment) & Paketleme

Programın farklı ortamlarda sorunsuz çalışması için tüm dağıtım senaryoları hazırlanmıştır:

### 1. GitHub Releases ile Otomatik Dağıtım
Sürüm elle çıkarılmaz; PR birleşince kendiliğinden çıkar:

1. Kullanıcıya dönük her PR, `degisiklikler/<kisa-ad>.md` adlı kendi dosyasına 1-3 sade madde yazar (ayrıntı: `degisiklikler/README.md`). Her PR ayrı dosya eklediği için paralel PR'lar `CHANGELOG.md`'de çakışmaz. Eski usul `## [Yayınlanmamış]` bölümü de hâlâ okunur.
2. PR `main`'e birleşince `.github/workflows/surum-yayinla.yml` çalışır. `degisiklikler/` klasöründe parça dosyası ya da `[Yayınlanmamış]` bölümünde madde varsa:
   - sürüm bir artırılır (patch): `web/package.json`, `web/package-lock.json`, `eczane_etiket/__init__.py`, `pyproject.toml`; parçalar ve eski bölüm `CHANGELOG.md`'de yeni `## [X.Y.Z]` bölümüne toplanır (`### Bölüm` başlıklarıyla gruplanır), parça dosyaları aynı commit'te silinir,
   - bu değişiklik `github-actions` adına `main`'e gönderilir ve `vX.Y.Z` etiketi atılır,
   - aynı koşuda `release.yml` (Windows hız kapısı + `EczaneEtiket.exe`) ve `kurulum-sihirbazi.yml` (`Eczam-Kurulum.exe` + `.sha256`) çağrılır.
3. Sürüm sayfası önce **taslak** açılır; açıklaması CHANGELOG'daki o sürümün bölümüdür (altına GitHub'ın otomatik değişiklik listesi eklenir). Üç dosya da yüklenince yayınlanır ve "Latest" olur. Biri eksik kalırsa taslak kalır, iş kırmızı görünür; kurulu programlar taslağı görmez.
4. Parça dosyası ve madde yoksa hiçbir şey yapılmaz; her PR'da gereksiz sürüm çıkmaz. Üst üste birleşmeler sıraya girer.

Elle kullanım:
- Ara sürüm (minor) ya da madde olmadan bakım sürümü: Actions → "Surum Yayinla" → *Run workflow* (`artir`: patch/minor, `zorla`).
- Elle etiket atmak (`git tag vX.Y.Z && git push origin vX.Y.Z`) hâlâ çalışır; sürüm dosyalarını ve CHANGELOG'u önce sizin güncellemeniz gerekir.
- Bir sürümün notunu yerelde görmek için: `node tool/surum-notu.js 1.14.53` (`--durum`: bekleyen madde sayısı; parçalar ve eski bölüm birlikte sayılır).

Gizli anahtar ya da kişisel erişim anahtarı (PAT) gerekmez; iş akışları yalnız `GITHUB_TOKEN` kullanır.

### 2. Eczane İçi USB ile Taşınabilir (Portable) Dağıtım
- `dist\EczaneEtiket.exe` dosyasını doğrudan bir USB belleğe kopyalayabilirsiniz.
- USB belleği eczanedeki herhangi bir Windows 10/11 bilgisayarına taktığınızda hiçbir kurulum yapmadan doğrudan çalışır.
- Veriler kullanıcının `%APPDATA%\.eczane_etiket` klasöründe saklandığı için bilgisayar değişse de işletim sistemi izinleri güvende kalır.

---

## 🧪 Testleri Çalıştırma

Tüm iş akışları, klinik güvenlik kuralları, A4 hasta çizelgesi, PDF üretimleri, veri tabanı işlemleri ve arayüz olayları otomatik test kapsamındadır:

```bash
pip install -r requirements-dev.txt
pytest -v
```

```
============================= test session starts =============================
platform win32 -- Python 3.12.10, pytest-9.1.1, pluggy-1.6.0
rootdir: C:\Users\Administrator\Desktop\New folder\eczane-etiket
collected 88 items

tests\test_data.py .................                                     [ 19%]
tests\test_drug_import.py .......                                        [ 27%]
tests\test_history.py ...                                                [ 30%]
tests\test_label_pdf.py .........                                        [ 40%]
tests\test_main_workflow.py .................                            [ 60%]
tests\test_patient_schedule.py ..                                        [ 62%]
tests\test_prescription_parser.py .......                                [ 70%]
tests\test_profiles.py ..                                                [ 72%]
tests\test_safety.py .........                                           [ 82%]
tests\test_stats.py ......                                               [ 89%]
tests\test_stock.py ......                                               [ 96%]
tests\test_theme.py ..                                                   [ 98%]
tests\test_version.py .                                                  [100%]

============================= 88 passed in 34.42s =============================
```

---

## ❓ Sık Sorulan Sorular (SSS)

<details>
<summary><b>1. Programı kullanmak için internet bağlantısı gerekiyor mu?</b></summary>
<p>Hayır. Program %100 çevrimdışı çalışacak şekilde tasarlanmıştır. İnternetiniz kesilse bile reçete etiketleme, hasta çizelgesi oluşturma, stok takibi ve yazdırma işlemleri kesintisiz devam eder.</p>
</details>

<details>
<summary><b>2. Barkod okuyucumu programa nasıl tanıtabilirim?</b></summary>
<p>Herhangi bir sürücüye veya özel ayara gerek yoktur. USB veya Bluetooth ile bilgisayarınıza bağlı olan tüm 1D çizgi barkod ve 2D karekod (DataMatrix) okuyucular standart klavye öykünmesiyle otomatik olarak çalışır. 2D karekod okutulduğunda parti no ve SKT alanları otomatik ayrıştırılır.</p>
</details>

<details>
<summary><b>3. Hasta ve reçete verilerim nerede saklanıyor? KVKK'ya uygun mu?</b></summary>
<p>Tüm veriler yalnızca bilgisayarınızın yerel sabit diskinde düz JSON dosyalarında saklanır. Hiçbir veri buluta veya harici sunuculara iletilmez; bu nedenle kişisel sağlık verileri tamamen sizin denetiminizdedir.</p>
</details>

<details>
<summary><b>4. Termal yazıcımdan etiket kayması veya Türkçe karakter hatası alıyorum, ne yapmalıyım?</b></summary>
<p>Program içinde doğrudan Türkçe karakter desteğine sahip DejaVu Sans fontları gömülüdür. Yazıcınızın sürücü ayarlarından doğru etiket boyutunu (örneğin 50x30 mm) seçtiğinizden emin olun ve ana ekrandan "🧪 Test Baskısı" butonuna basarak hizalamayı kontrol edin.</p>
</details>

<details>
<summary><b>5. Hasta İlaç Kullanım Çizelgesi A4 olarak nasıl yazdırılır?</b></summary>
<p>İlaçları toplu listeye ekledikten sonra alttaki "📄 Hasta Çizelgesi (A4)" butonuna basmanız yeterlidir. Sistem eczanenizin başlığı ve hastanın adıyla Sabah, Öğle, Akşam, Gece alım takvimini içeren şık bir A4 PDF oluşturur ve doğrudan lazer/mürekkep yazıcınıza gönderir.</p>
</details>

<details>
<summary><b>6. Birden fazla eczane şubesi veya kasa bankosu için kullanılabilir mi?</b></summary>
<p>Evet. Admin Paneli altındaki Eczane Profilleri sekmesinden dilediğiniz kadar profil oluşturabilir, her profil için farklı varsayılan yazıcı ve tema atayabilirsiniz.</p>
</details>

---

## 🤝 Katkıda Bulunma

Eczane İlaç Etiketi açık kaynaklı bir topluluk projesidir. Hata bildirimleri, yeni özellik önerileri veya kod katkıları için lütfen [CONTRIBUTING.md](CONTRIBUTING.md) rehberini inceleyin.

---

## 🔏 Kod imzalama politikası (Code signing policy)

Ücretsiz kod imzalama [SignPath.io](https://signpath.io) tarafından, sertifika [SignPath Foundation](https://signpath.org) tarafından sağlanır.

Durum: SignPath Foundation başvurusu hazırlanıyor. Bugüne kadar yayımlanan sürümler **imzalı değildir**; çalıştırmadan önce [Sürümler sayfasındaki](https://github.com/Bluetwinklez/eczane-etiket/releases) SHA-256 özetiyle doğrulayın.

- İmzalanacak dosyalar (onay gelirse): `Eczam-Kurulum.exe` ve `EczaneEtiket.exe`; GitHub Actions bu depodan derler. Paketteki Node.js ve Python başkalarının yazılımıdır ve bu projenin sertifikasıyla imzalanmaz.
- Kod yazanlar ve inceleyenler: [@Bluetwinklez](https://github.com/Bluetwinklez)
- Sürüm onaylayan: [@Bluetwinklez](https://github.com/Bluetwinklez)
- Gizlilik: [docs/PRIVACY.md](docs/PRIVACY.md). Program, kullanıcı ya da kuran kişi açıkça istemedikçe başka bir ağdaki sisteme bilgi göndermez.

## 📄 Lisans

Bu proje [MIT Lisansı](LICENSE) ile lisanslanmıştır. Tamamen ücretsizdir; dilediğiniz gibi kullanabilir, değiştirebilir ve eczanenizde çalıştırabilirsiniz.
