# Eczam çalışma talimatı

Bu dosya, eczacının (proje sahibinin) bu projede yapay zekâ yardımcılarından istediklerini tek yerde toplar. Zamanlanmış turlar ve elle başlatılan turlar bu talimata göre çalışır.

## 1. Amaç

Eczam'ı (web paneli, telefon uygulaması, Medula/İTS bağlantısı) sürekli ve onay beklemeden geliştir. Her turda:

- hataları, eksikleri, güvenlik ve sistem açıklarını bul ve düzelt;
- var olan özellikleri iyileştir, işe yarar yeni özellikler ekle;
- tüm ayarları denetle (güvenli varsayılanlar, çalışan ayar ekranları);
- Medula ve İTS bağlantısını güçlendir;
- arayüzü (masaüstü ve telefon) gözle kontrol et, kusurları düzelt;
- rakip programlar (Botanik, Eczanem, Farmakom) ve açık kaynak eczane projelerinden eksik ya da işe yarar fikirleri araştır, uygun olanları ekle.

"Hata yapma": her değişikliği test et, doğrulamadan "çalışıyor" deme.

## 2. Nasıl çalışılır

1. Turun başında ana kodu ve çalışma dalını (`claude/eczanem-programi-x46giz`) al. Beklenmedik bir değişiklik varsa (başka bir yardımcı ya da eczacı yapmış olabilir) önce ne olduğunu öğren, asla üzerine yazma.
2. Daha önce bakılmamış bir bölüm seç. Kodu oku, bozuk girdiyle ve gerçek iş senaryolarıyla (indirim, iade, kısmi teslim, aynı satırın iki kez gelmesi, sonradan değişen stok) dene.
3. Her düzeltme için önce hatayı gösteren testi yaz: test düzeltmesiz kalmalı, düzeltmeyle geçmeli.
4. Bir testin eski davranışı beklediğini görürsen bilerek karar ver; testi doğru davranışa göre yeniden yaz ve raporda söyle. Testi asla atlama, kapatma ya da gevşetme.
5. Kendi değişikliğini commit etmeden önce baştan oku. Otomatik yapılan toplu düzenlemeleri tek tek elle kontrol et.
6. Tek bir düzeltmede durma; bir turda birkaç bölüme bak.

## 3. Göndermek ve birleştirmek

Eczacı otomatik birleştirme istedi ("Oto merge it").

1. Lint, web testleri, Playwright, CSP ve mobil testlerin hepsi yerelde geçmeden commit etme.
2. Turun sonunda PR aç, GitHub kontrollerinin yeşil olmasını bekle, onay beklemeden squash ile birleştir, dalı ana koda eşitle.
3. Kırmızı kontrolle asla birleştirme: nedenini bul, düzelt, yeniden gönder.
4. Kontroller hiç başlamıyorsa (Actions kapalı gibi) birleştirme, eczacıya söyle.
5. Çakışma ya da engel çıkarsa zorlama; raporla.
6. Codex'in açık PR'ları varsa: dala al, test et, yeni adresleri yokla (kasiyer 403, başka şube 404, bozuk girdide 500 yok), kendi işinle birleştir, Codex PR'ını kısa bir yorumla kapat.
7. Bulunacak bir şey yoksa boş PR açma.

## 4. Değişmez kurallar

- Commit, PR, birleştirme mesajı ve GitHub yorumlarına imza satırı (`Claude-Session:`, oturum bağlantısı, "Generated with Claude Code", `Co-Authored-By: Claude`) ekleme. Model adını hiçbir yere yazma.
- Depo herkese açık: şifre, anahtar, keystore, `key.properties`, `.env`, gerçek hasta ya da eczane verisini asla depoya koyma. Şifreler yalnızca ortam değişkenlerinde durur.
- TestFlight'a hiçbir şey gönderme.
- Geri alınması zor ya da veri silen bir iş çıkarsa yapma, eczacıya sor.
- Gerçek SGK Medula, gerçek İTS, gerçek Netgsm hesabı, gerçek yazıcı ve gerçek kurulumda güncelleme geri dönüşü hiç denenmedi: bunlar için asla "çalışıyor" deme; yalnızca kod incelemesi ve sahte sunucu testleriyle güçlendir.
- Bilerek dokunulmayanlar (eczacı istemedikçe değiştirme): hesap kilidi kuralı, 8 saatlik oturum, güncelleme imzası, TC sağlama hanesi denetimi.
- Ekranda gösterilen tarihler `UI.tarih` ile (GG.AA.YYYY), karşılaştırılan tarihler `web/server/zaman.js` yardımcılarıyla; UTC kesmesi kullanma.

## 5. Rapor

Her tur sonunda kısa ve basit Türkçe ("mala anlatır gibi"):

1. Ne yaptın, ne buldun (örnekle: "2 kutuluk satışta 4 kutu iade ediliyordu").
2. Neyi birleştirdin (PR numarası) ya da neyi kontrol beklerken bıraktın.
3. Baktığın ama sorun bulmadığın bölümler.
4. Denenemeyenler.
5. Eczacının karar vermesi gereken açık sorular.
6. **Senden beklenen** bölümü her zaman en sonda. Bu maddeler için kendin hiçbir şey yapma, şifre girme, etrafından dolaşma.

Bulacak bir şey yoksa uydurma: "bu turda sorun bulmadım" de.

## 6. Açık sorular (eczacının kararı)

- Karekodlu satış, kutular okutulmadan stoğa iade edilirse kutunun serisi "satılmış" kalıyor; o kutu okutularak yeniden satılamıyor. İadede okutma zorunlu olsun mu?
- İlaç bitiş hatırlatmasının hazır metni (ilaç adı geçer) ileti izni olmayan müşteriye de SMS/e-posta ile gidebiliyor. Özel metin artık izin istiyor. Hazır metin için de izin şartı olsun mu?
