Kırılgan testlerde olay sırasını düzelt ve kasa yoklamasını koru

- OCR: piksel döngülerindeki tekrarlı Math çözümlemesi özellikle VM bağlamında pahalıydı. İşlevler yerel bağlara alındı; 12 ölçümde 1473–1669 ms yerine 54–71 ms görüldü. Dört sentetik boyutta çıktı piksel piksel aynı. 2000 ms sınırı korundu.
- Aday listeleri: eşzamanlı SQLite okumaları ana olay döngüsünü engelliyordu. Aynı SQL mevcut salt okunur işçi havuzuna taşındı; depo iade gruplaması ve JSON üretimi de işçide yapılıp tampon olarak aktarılıyor. Bellek/açık işlem yolu, şube filtreleri ve SQL planı kontrolleri korundu; dolu sonuç eşdeğerliği ve yeni commit görünürlüğü sınandı.
- İki sekme: menünün değişmesi liste isteğinin bitmesi sayılıyordu; geciken liste ile otomatik kilit yarıştırılınca 423 ve “Ekran kilitli” hatası üretildi. Liste sonucu, storage olayı ve sunucunun kilit yanıtı bekleniyor; ortak saat kontrollü ilerletiliyor.
- Döviz/özel sigorta: fişin açılması satış sonrası kasa çiziminin bittiğini garanti etmiyordu. Yeni kasa formu beklenip doğru fiş kapatılıyor. Başlangıçtaki 12 yük tekrarı özgün CI hatasını üretmedi; bu hatanın birebir CI nedeni kesinleştirilemedi.
- Mobil oturum: servis çalışanının denetimi devralması page.route ile kurulan 401 yanıtını atlatıyordu; WebKit'te üretildi. Yalnızca bu senaryoda SW engellendi, ilk rozetin işlenmesi ve gerçek 401 yanıtı bekleniyor. Ayrı SW çevrimdışı testi korundu.

Doğrulama: başlangıçta üç eşzamanlı süreçle 12 tekrar yapıldı; OCR 5/12, aday testi 12/12 başarısızdı. Güncel OCR 20/20 geçti. Chromium ve WebKit'te üç senaryo motor başına 20'şer kez, toplam 120/120 geçti; yeniden deneme yok. Lint geçti.

Güncel aday testi üç eşzamanlı kopyayla 20 kez çalıştırıldı: 17/20 geçti. Kasa yoklaması p95 ilaç bitişinde 6,6–43,2 ms, depo iadede 5,4–13,0 ms; önceki 183–263 ms engelleme giderildi. Ancak üç koşuda ilaç bitişi HTTP p95 bütçesi aşıldı (en yüksek 732 ms). Bu kalan performans kırılganlığı çözülmüş sayılmıyor; doğrulamalar ve süre sınırları gevşetilmedi.

Tam Node paketi bir kez `node --test --test-concurrency=3 --no-warnings=ExperimentalWarning "tests/**/*.test.js"` ile başlatıldı. Hata bildirmeden tasarım testlerine kadar ilerledi; çıktı beş dakikadan fazla durunca kesildi. Bitiş özeti yok; tam paket geçti denmiyor. Sıradaki Windows güncelleme testinde alt süreç zaman sınırı olmayan execFileSync bulunuyor; takılmanın kesin yeri doğrulanmadı. İsteğe bağlı 15 dakikalık bellek koşusu çalışmadı. Ortam değişkeni nedeniyle atlanan Chromium kontrast kontrolü, kurulu headless-shell yolu verilerek ayrıca çalıştırıldı: 6/6 geçti.

Tekrarlanabilir tarayıcı denetimi: web/ içinde ECZAM_WEBKIT=1 ortamıyla `node node_modules/@playwright/test/cli.js test --config=e2e/kirilgan.config.cjs --repeat-each=20 --workers=3 --retries=0`.

Ek aşırı yük denemesinde altı tarayıcı işçisi ve üç aday süreci birlikte bellek taşmasına ve HTTP bütçesi aşımına yol açtı. Depoda SQLite CPU süresi için ayrı kalibrasyon bulunmadı; mevcut auth/me kalibrasyonu ve 350 ms HTTP bütçesi değiştirilmedi.

Noesis kaynağı: “Eczam #286 — test ve squash sonucu”. Sonuç notunun kaydı, exec kipinde etkileşimli onay kullanılamadığı için Noesis aracı tarafından iptal edildi. Yalnızca sentetik veri kullanıldı; yeni paket ve commit yok. Gerçek eczane bilgisayarı, telefon ve cihaz entegrasyonları doğrulanmadı.
