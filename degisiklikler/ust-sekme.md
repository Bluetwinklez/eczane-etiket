# Üst sekmeli gezinme düzeni

Sol yan menü kaldırıldı ve masaüstünde (768 px ve üstü) iki satırlı üst sekmeli düzene geçildi.

## Neler değişti?
- **1. satır (üst şerit):** Logo, eczane adı, yalnız yazılı 7 kategori sekmesi (*Ana Sayfa, Satış, Stok, Alış, Hastalar, Para, Yönetim*) ve sağda Hızlı ara (`Ctrl+K`), Hızlı satış (`F9`), bağlantı durumu, bildirim, asistan ve kullanıcı menüsü.
- **2. satır (sayfa sekmeleri):** Seçili kategorinin sayfaları düz yazı sekmeleri olarak gösterilir. Sabitlenen sayfalar satırın başında yer alır. Sığmayan sayfalar sağdaki **Diğer** açılır listesine taşınır. Tek sayfalı kategoride (*Ana Sayfa*) 2. satır çizilmez.
- **İç sekmeler:** Sayfa başlığı altındaki iç sekmeler yalnız alt çizgiyle daha hafif gösterilir.
- **Sayaç ve rol süzgeci:** Stok ve Alış sayaçları hem kategori hem sayfa sekmesinde görünür. Rol ve `telefon_bagla` süzgeçleri korunur; boş kalan kategori çizilmez.
- **Menüyü daralt kaldırıldı:** `#kenar-btn`, `data-kenar` ve `eczanem-kenar` depolama anahtarı kaldırıldı.
- **Telefon (< 768 px):** Alt gezinme çubuğu korunur. Menü düğmesi yandan çekmece yerine aynı 7 kategori altında arama kutulu tam ekran liste (`#tam-menu`) açar.
- **Klavye ve erişilebilirlik:** Etkin kategori ve etkin sayfada `aria-current`, sekmeler arasında `ArrowLeft`/`ArrowRight`/`Home`/`End` tuşları, **Diğer** listesinde `ArrowDown`/`ArrowUp`/`Escape` desteği ve tam ekran menüde odak tuzağı eklendi.
- **Çoklu dil:** Yeni etiketler (`Para`, `Kategoriler`, `Sayfa sekmeleri`, `Sayfa ara…`, `Eşleşen sayfa yok`, `Diğer sayfalar`) `web-dil.js` dosyasına eklendi; kullanılmayan daraltma metinleri temizlendi.
- **Testler:** `web/tests/ust-sekme.test.js` ve `web/e2e/ust-sekme.spec.js` eklendi; eski kabuk testleri yeni ulaşma yollarına göre güncellendi.

## Doğrulanmadı
Bu çalışma oturumunda komut, test, lint ve tarayıcı çalıştırılması kapalı olduğu için birim testleri (`npm test`), lint (`npm run lint`), kontrast ve Playwright e2e kontrolleri bu oturumda **doğrulanmadı**.
