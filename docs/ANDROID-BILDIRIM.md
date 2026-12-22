# Android telefon bildirimi kurulumu

Android bildirimi, Google'ın Firebase Cloud Messaging (FCM) hizmetiyle gönderilir. Kurulum yapılmazsa
program ve uygulama eskisi gibi çalışır; yalnız Android bildirimi kapalı kalır. iPhone ayarları değişmez.

Bildirim metinleri iPhone ile aynıdır ve geneldir (ör. "Yeni fatura bildirimi"); hasta, müşteri, reçete ya
da tutar bilgisi taşımaz. Bilgisayarın gönderim yapabilmesi için internete çıkabilmesi gerekir
(`oauth2.googleapis.com` ve `fcm.googleapis.com`, HTTPS).

## 1. Firebase projesi

1. <https://console.firebase.google.com> adresinde Google hesabınızla yeni bir proje oluşturun.
   Google Analytics gerekmez.
2. Projeye **Android** uygulaması ekleyin. Paket adı tam olarak `com.bluetwinklez.eczam` olmalıdır.
3. Verilen `google-services.json` dosyasını indirin.
4. **Proje ayarları > Cloud Messaging** sekmesinde "Firebase Cloud Messaging API (V1)" etkin olmalıdır.

## 2. Uygulama (google-services.json)

`google-services.json` depoya **eklenmez** (`.gitignore` içindedir).

- GitHub ile derleme: depoda **Settings > Secrets and variables > Actions** altında
  `ANDROID_GOOGLE_SERVICES_JSON` adlı secret oluşturun; değeri dosyanın içeriğinin tamamıdır.
  "Android Play Console iç test" iş akışı dosyayı derleme sırasında yazar.
- Kendi bilgisayarınızda derleme (Android Studio): dosyayı `mobil-uygulama/android/app/google-services.json`
  konumuna koyun.

Secret ya da dosya eklendikten sonra uygulamayı yeniden derleyip telefona kurmanız gerekir.

## 3. Bilgisayar (hizmet hesabı)

1. Firebase'de **Proje ayarları > Hizmet hesapları > Yeni özel anahtar oluştur** ile JSON dosyasını indirin.
   Bu dosya gizlidir: kimseyle paylaşmayın, depoya ya da uygulamaya koymayın.
2. Dosyayı Eczam'ın çalıştığı bilgisayarda, program klasörünün dışında yalnız sizin erişebileceğiniz bir yere koyun.
3. `web/.env` dosyasına yolunu yazın:

   ```
   ECZAM_FCM_SERVICE_ACCOUNT_FILE=C:\Eczam\firebase-hizmet-hesabi.json
   ```

   Dosya yerine JSON'un kendisi tek satır olarak `ECZAM_FCM_SERVICE_ACCOUNT` ayarına da verilebilir.
4. Eczam'ı yeniden başlatın. Ayar hatalıysa Sistem > Kurulum listesinde uyarı görünür.

## 4. Deneme

1. Uygulamayı telefona kurun ve bilgisayara **QR koduyla** bağlayın (adresi elle yazarak yapılan bağlantıda
   Android bildirimi açılamaz).
2. Telefonda **Profil > Telefon bildirimleri > Bu telefonda bildirimleri aç** düğmesine dokunun. Android 13 ve
   üzerinde izin penceresi bu anda açılır; izin verin.
3. Uygulamayı arka plana alın. Bilgisayarda bir bildirim oluşturan işlemi yapın (ör. telefondan ya da
   bilgisayardan bir fatura okutup okumanın bitmesini bekleyin). Kritik stok ve gün sonu bildirimleri
   zamanlanmış denetimle, günde en fazla bir kez gider.
4. Kapatma: aynı düğme, "Sunucuyu değiştir" ya da "Çıkış yap" telefonun kaydını siler.

Profil ekranındaki yazılar:

| Yazı | Anlamı |
| --- | --- |
| Bu bilgisayarda Android telefon bildirimi henüz kurulmamış. | 3. adım eksik ya da ayar okunamıyor. |
| Bu uygulama sürümünde telefon bildirimi yok. | Uygulama `google-services.json` olmadan derlenmiş (2. adım). |
| Telefon bildirimi için uygulamayı güncelleyin ve bilgisayarın QR koduyla bağlanın. | Eski uygulama sürümü ya da QR ile eşleşmemiş bağlantı. |

Bildirime dokunmak uygulamayı açar.
