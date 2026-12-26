# Eczam telefon bağlantısı

## Telefonu bağlayın

1. Eczane bilgisayarında Eczam’ı açık tutun. Telefonu eczanenin personel Wi-Fi ağına bağlayın. Bilgisayar kabloyla bağlıysa kablo ve Wi-Fi aynı modemin yerel ağına bağlı olmalı.
2. Bilgisayarda Eczam’a yönetici olarak girin ve **Telefonu Bağla** ekranını açın. **Bilgisayarın bağlantı adresleri** altında birden çok adres varsa telefonla aynı ağa bağlı Wi-Fi veya Ethernet adresini **QR kodunun adresi** listesinden seçin.
3. Telefonda Eczam Mobil’i açıp **Bağlantı QR kodunu okut** düğmesine dokunun. Kamera ve **Yerel Ağ** izni sorulursa izin verin. Bilgisayardaki QR kodunu okutun.
4. Telefonda ve bilgisayarda gösterilen eşleştirme kodlarını karşılaştırın. Kodlar aynıysa bilgisayarda **İzin ver**’e basın. Ardından telefonda Eczam hesabınızla giriş yapın.

QR okunmazsa Eczam Mobil’de **Sunucu seç**’e dokunun. **Sunucu adresi** alanına bilgisayardaki adresi ekranda gösterildiği gibi yazıp **Bağlan**’a dokunun. Safari kullanıyorsanız **Telefon giriş adresini aç** bağlantısının adresini Safari’ye yazın.

## iPhone’da Yerel Ağ izni ve sertifika

**Yerel Ağ** iznini sonradan açmak için iPhone’da **Ayarlar → Gizlilik ve Güvenlik → Yerel Ağ** bölümünden **Eczam**’ı açın. Ardından uygulamada yeniden deneyin. [Apple’ın Yerel Ağ yardım sayfası](https://support.apple.com/tr-tr/102229)

Safari’de güvenli bağlantı (HTTPS) ve barkod kamerası için eczanenizin Eczam sertifikasını bir kez kurun.

1. **Telefonu Bağla** ekranında sertifika bölümü varsa, iPhone’da Safari’ye bilgisayarın ekranda gösterilen HTTP adresini yazıp sonuna `/eczam-ca.crt` ekleyin. **İzin Ver**’e dokunun.
2. **Ayarlar → Profil İndirildi** veya **Ayarlar → Genel → VPN ve Aygıt Yönetimi** bölümünden **Eczam Yerel Sertifika Yetkilisi** profilini açın. **Daha Fazla Bilgi** altındaki **SHA-256 parmak izini** bilgisayardaki değerle karşılaştırın. Eşleşiyorsa **Yükle**’ye dokunun. [Apple’ın profil yükleme adımları](https://support.apple.com/tr-tr/102400)
3. **Ayarlar → Genel → Hakkında → Sertifika Güven Ayarları** bölümünde **Eczam Yerel Sertifika Yetkilisi** için tam güveni açın. Safari’de ekrandaki HTTPS giriş adresini yeniden açın. [Apple’ın sertifika güveni adımları](https://support.apple.com/tr-tr/102390)

## Windows ağı ve isteğe bağlı sabit adres

**Ortak (Genel)** ağı Windows daha sıkı korur. **Bağlantı denetimi** erişim sorunu gösterirse, yalnızca güvendiğiniz eczane ağında **Windows Ayarları → Ağ ve İnternet → Wi-Fi veya Ethernet → Bağlı ağın özellikleri** yolundan **Özel**’i seçebilirsiniz. **Yeniden denetle**’ye basın. Eczam güvenlik duvarı kuralı eksikse, kurulum klasöründeki `eczam-guvenlik-duvari.bat` dosyasını yönetici olarak çalıştırıp yeniden denetleyin. [Microsoft’un ağ profili adımları](https://support.microsoft.com/tr-tr/windows/experience/connectivity-networking/essential-network-settings-and-tasks-in-windows)

**Modemde sabit adres (isteğe bağlı).** Bilgisayarın adresi sık değişiyorsa modemin **Adres ayırma** veya **DHCP rezervasyonu** bölümünde, bağlı cihazlar listesinden eczane bilgisayarını seçip mevcut adresini ayırın. Menü adı modeme göre değişebilir. Ardından **Telefonu Bağla** ekranında adresi yeniden denetleyin. Modemin adresi (ağ geçidi) ve bilgisayarın IP ve MAC adresi aynı ekrandaki **Ağ ayarları** bölümünde yazar. Wi-Fi kullanıyorsanız Windows’taki **Rastgele donanım adresleri** bu ağ için kapalı olmalı.

**Windows’ta elle sabit adres (ikinci yol).** Modemde adres ayıramıyorsanız önce ekrandaki değerleri ve DNS sunucularını not alın. **Windows Ayarları → Ağ ve İnternet → Ethernet veya Wi-Fi → Bağlı ağın özellikleri → IP ataması → Düzenle → El ile → IPv4** yolundan aynı değerleri girin. Modem bu adresi başka cihaza da verirse ikisi çakışır. Sorun olursa aynı yerden **Otomatik (DHCP)** seçin.

Eczam ağ profilini ve adresi yalnız okur, değiştirmez.

## Sorun giderme

| Belirti | Olası sebep | Çözüm |
| --- | --- | --- |
| Menü yok | Yönetici girişi yok | Eczane bilgisayarında Eczam’a yönetici olarak girin. |
| QR okunmuyor | Kamera izni kapalı | Eczam’a kamera izni verin veya adresi elle yazın. |
| Kodlar farklı | Başka bir istek açık | Onay vermeyin. Kendi QR kodunuzu yeniden okutun. |
| Telefon bilgisayarı bulamıyor | Misafir ağı veya Yerel Ağ izni | Personel Wi-Fi ağına geçin ve izni açın. |
| Adres listesi boş | Eczam dinlemiyor veya ağ bağlantısı yok | Bilgisayarın ağını kontrol edin, Eczam’ı yeniden açıp denetleyin. |
| Adres var ama açılmıyor | Windows ağı veya Eczam kuralı | Bağlantı denetiminde ağ profilini ve güvenlik duvarı kuralını kontrol edin. |
| Safari güven uyarısı veriyor | Sertifikaya güven verilmedi veya adres uyuşmuyor | Sertifika adımlarını kontrol edin. Gerekirse Eczam’ı yeniden açıp uyumlu HTTPS adresini seçin. |
| Kayıtlı adres açılamıyor | Bilgisayarın adresi değişmiş olabilir | Yeniden denetleyin ve güncel QR kodunu okutun. Sık oluyorsa modemde adresi ayırın. |

## Hat C — 20 dakikalık deneme (8 adım)

1. **2 dk** — Eczam’ı açık tutun. Telefonu personel Wi-Fi ağına alın.
2. **2 dk** — Yönetici olarak **Telefonu Bağla** ekranını açın. **Yeniden denetle**’ye basıp adresi, ağ profilini ve Eczam kuralını kontrol edin.
3. **3 dk** — QR kodunu Eczam Mobil’den okutun. İstenirse kamera ve Yerel Ağ izinlerini verin.
4. **2 dk** — İki ekrandaki kodu karşılaştırın. Aynıysa onaylayın ve telefonda giriş yapın.
5. **3 dk** — Uygulamayı tamamen kapatıp yeniden açın. Kayıtlı bilgisayara erişmeyi deneyin.
6. **3 dk** — Sertifika bölümünden iPhone kurulumunu izleyin. Safari’de HTTPS girişini açmayı deneyin.
7. **3 dk** — iPhone’da Eczam’ın Yerel Ağ iznini geçici olarak kapatıp yeniden bağlanmayı deneyin. Ardından izni açıp tekrar deneyin.
8. **2 dk** — Sonuçları adım numarası ve varsa ekrandaki hata mesajıyla kaydedin. Denemede yalnızca uydurma kayıt kullanın.
