# Eczam Mobil — iOS kabuğu (Capacitor)

Bu klasör, `/mobil` adresindeki Eczam Mobil uygulamasını (PWA) **App Store'a gönderilebilir iOS uygulamasına** saran ince kabuktur. Uygulamanın kendisi sunucudan yüklenir. İlk açılışta kabuk eczanedeki Eczam'ı yerel ağda kendisi arar (yaygın 192.168.x / 10.x ağlarında 3000 portunda `/api/health` yoklanır); bulunca adresi kaydeder ve WebView'ı `<sunucu>/mobil/` adresine yönlendirir. Bulamazsa ya da sunucu internetteyse adres elle girilir. Kayıtlı yerel sunucuya ulaşılamazsa (modem yeni IP vermişse) yeniden aranır.

```
www/            Yerel bağlantı ekranı (baglan.html/js/css, logo, yazı tipleri)
scripts/        hazirla.js — logo ve yazı tiplerini web/public'ten kopyalar
ios/            Xcode projesi (Swift Package Manager; CocoaPods gerekmez)
capacitor.config.json
```

```bash
npm ci
npm test         # kabuk testleri
npm run senkron   # www'yi hazırlar ve iOS projesine kopyalar
npm run ios:ac    # Xcode'u açar (Mac gerekir)
```

Yayın adımlarının tamamı: **[docs/APP_STORE_RELEASE.md](../docs/APP_STORE_RELEASE.md)**

Notlar:
- `server.allowNavigation` `["*"]` olmalı: her eczanenin sunucu adresi farklıdır; boş liste olursa Capacitor sunucu sayfasını uygulama yerine Safari'de açar. Bu ayar eklenti yetkisi vermez: Capacitor köprüsü iki telefonda da yalnız uygulamanın kendi bağlantı sayfasına açıktır (`MainActivity.kopruyuKabugaBagla`, `KabukKoprusu`); sunucu sayfası yalnız `EczamDepo` kanalını kullanır.
- Kullanıcı agent'ı `EczamApp/1.0` içerir; mobil arayüz bunu görünce Profil'de "Sunucuyu değiştir" düğmesini gösterir.
- Internet adresleri HTTPS gerektirir; yalnızca yerel ağ adresleri (localhost, 10.x, 192.168.x, 172.16–31.x, *.local) HTTP ile açılabilir.
- Bu proje Linux'ta üretildi; imzasız derleme GitHub Actions macOS çalıştırıcısında başarılı (BUILD SUCCEEDED). İmzalama, TestFlight ve gerçek cihaz denemesi henüz yapılmadı.

## GitHub Actions

| İş akışı | Ne yapar |
|---|---|
| `mobil-ci.yml` | Linux: kabuk testleri, Capacitor eşitleme, Python araç testleri |
| `ios-compile.yml` | macOS: imzasız iOS derleme kontrolü |
| `testflight.yml` | macOS: imzala + TestFlight'a yükle (modlar: yükle / yalnızca imzala / yalnızca kimlik kurulumu) |
| `app-store-durumu.yml` | App Store Connect durumunu özetler (salt okunur) |

Secret listesi ve adımlar: [APP_STORE_RELEASE.md](../docs/APP_STORE_RELEASE.md).

## iPhone bildirimleri

Apple Developer hesabında Eczam uygulama kimliği için Push Notifications
yetkisi gerekir. Yeni App Store sağlama profili bu yetkiyi içermelidir.
TestFlight iş akışı uygulama arşivindeki yetkiyi kontrol eder.

Eczam sunucusunda `ECZAM_APNS_KEY_ID`, `ECZAM_APNS_TEAM_ID` ve
`ECZAM_APNS_PRIVATE_KEY` ortam değişkenlerini tanımlayın. Özel anahtarı
sunucunun gizli değişken deposunda saklayın. Topic varsayılanı
`com.bluetwinklez.eczam`, isteğe bağlı değişken `ECZAM_APNS_TOPIC`.
Geliştirme imzalı aygıtta test için `ECZAM_APNS_SANDBOX=1` kullanın.
APNs bilgileri eksikse sunucu telefon bildirimi göndermez.

Eczam Mobil’de **Profil → Telefon bildirimleri** altında bu iPhone için
bildirim iznini verin ve almak istediğiniz bildirimleri seçin.
