# Eczam: 8–9 Aralık 2026 çalışma raporu

Bu belge, bu oturumda yapılan bütün işleri, aynı gün başka oturumların yaptıklarını, açık kalanları ve senden beklenenleri anlatır. Saatler UTC'dir; Türkiye saati için 3 saat ekle.

---

## 1. Kısa özet

- Gün başında `main` bozuktu: v15 arayüzü ve "Eczam v3" temaları PR açılmadan doğrudan gönderilmişti. Önce `main` yeniden yeşile döndü.
- Sonra bulut istemindeki 7 işin hepsi bitti. Yolda çıkan hatalar düzeltildi.
- Gün sonunda:
  - Telefon şifresiz bağlanıyor: telefonda kod çıkıyor, bilgisayarda "İzin ver" deniyor.
  - Demo telefon uygulamasından kaldırıldı.
  - Etiket programı ve web panelinde iki küçük hata daha düzeltildi.
- Sürümler: 1.14.13'ten 1.14.26'ya. GitHub'da en son yayınlanan sürüm **v1.14.22**. **v1.14.23 – v1.14.26 yayınlanmadı.**
- Bu oturumda `main`'e giren PR'lar: **#215–#220, #232, #233, #234**. **#235** GitHub kontrollerini bekliyor; geçince kendiliğinden birleşecek.

---

## 2. Bu oturumda yapılanlar (sırayla)

### #215: `main` yeşile döndü + Etiket 1.14.13 (tur 3)
- **Kırık testler düzeldi:** Doğrudan gönderilen v15 commit'i 1 birim testini ve 7 Playwright testini kırmıştı. Hepsi düzeldi.
- **Erişilebilirlik:** Sol menüdeki durum kutusu (`sb-durum`) düzeltildi.
- **Kasiyer yetkisi:** Kasiyer artık yetkisi olmayan bir isteği atmıyor. Emanet ve Mal Kabul bağlantıları kasiyere görünmüyor.
- **Kısayollar:**
  - F5 yeniden sayfayı yeniliyor (önceden Emanetler'e gidiyordu).
  - F3, F4 ve F6 yalnızca ana sayfada çalışıyor.
- **Olmayan sayfaya giden bağlantılar kaldırıldı:** `#kullanim-etiketleri` diye bir sayfa yoktu; oraya giden bağlantılar silindi.
- **Ana sayfa artık doğru bilgi gösteriyor:**
  - "Medula · İTS bağlı" yalanı kalktı. Durum gerçek ayara göre yazılıyor ("kapalı" ya da "ayarlanmadı", gri nokta).
  - Sahte `#İTS` etiketi ve "Satış kaydı doğrulandı" yazıları kaldırıldı.
  - "Satış & ÖKC Fiş Kes" düğmesinin adı "Satışa git" oldu.
  - Etiket önizlemesindeki sabit "SABAH 1, AKŞAM 1" yazısı kaldırıldı.
- **Satış kartı düzeldi:**
  - Tutar, kalem sayısı ve ödeme türü artık doğru (eskiden "1 kalem · Nakit · 0,00 TL" çıkıyordu).
  - Saat yerel saatle gösteriliyor (eskiden 3 saat geri).
  - Kartta satışı yapan kişinin baş harfleri görünüyor.
- **Kaybolan bölümler geri geldi:** bugünkü ciro, satış adedi, aylık hedef, stok uyarıları ve "Yapılacaklar".
- **Tur 3 (1.14.13) birleşti:**
  - Doz ızgarası düzeldi ("Günde 2x1,5" artık "1/5" çıkmıyor).
  - Geçmişteki bitiş günü ve güvenli JSON yazma düzeltildi.
  - Veresiye, çek/senet, kasa kapanışı ve satış iadesi düzeltmeleri.

### #216: Kararlar + Etiket 1.14.14
- **Rakip ürün adları silindi:** Kodda, CSS'te, testlerde ve belgelerde geçen bütün adlar nötr adlarla değişti ("banko tahtası", "4 bölmeli doz çizelgesi", "durum şeridi").
  - Rakip adlı koyu tema anahtarı `oled_dark` oldu. Eski anahtar yeni anahtara yönleniyor, böylece kayıtlı profiller bozulmuyor.
- **"Renk ve temaya dokunma" kuralı talimattan kaldırıldı.**
- **Doz çizelgesi artık etikete basılıyor:** SABAH / ÖĞLE / AKŞAM / GECE, 50×30, 60×40 ve 80×50 etiketlerde. Canlı önizleme de aynısını gösteriyor.
- **Etiket programındaki bütün düğmeler her temada okunuyor.** Kontrast testi eklendi: düğme ve yazılar için oran en az 4,5.
- **Koyu tema ayrımı:** Temanın koyu olup olmadığı artık ayrı bir alanla belirleniyor (`is_dark`). Eskiden kod yalnızca `"dark"` adına bakıyordu.

### #217: Web görünüm düzeltmeleri
- **Gece modu ve klasik görünüm:** Okunmayan yazı kalmadı. "Normal / Aktif" rozetleri ve "Reçete fotoğrafı çek" düğmesi artık okunuyor.
- **1440 pikselden dar ekran:** Sağ panel, karta tıklayınca sağdan açılan bir çekmece oldu (Esc ya da kapat düğmesiyle kapanıyor).
- **Hızlı satış düğmesi:** Yüzen "Hızlı satış" düğmesi artık başka düğmelerin üstüne binmiyor.
- **Telefon:** Sayfa başlığı artık "A…" diye kesilmiyor.
- **Renk seçeneği:** "Turuncu / Klasik" seçeneği tasarımla uyuşmuyordu, kaldırıldı.
- **Yazı boyutu:** Ana sayfadaki en küçük yazı 12 piksel oldu.
- **Küçük düzeltmeler:**
  - İndirim yokken "-0,00 TL" yazmıyor.
  - Oturum kilitliyken süresi dolarsa şifre iki kez sorulmuyor.

### #218: Yeni özellikler (sürüm 1.14.15)
- **Ana sayfadan hızlı satış:** Barkodla ya da adla ürün aranıyor, seçilen ürün satış sepetine aktarılıyor. "Parçalı" ödemede nakit ve kart ayrı yazılabiliyor.
- **Kullanım etiketi sayfası:** 50×30 etiket, 4 bölmeli doz çizelgesiyle. F10 bu sayfayı açıyor.
- **Kasa:** Nakit "alınan → para üstü" hesabı.
- **Emanet:** Tek tıkla WhatsApp ya da SMS.
- **Parti uyarısı:** Daha yakın SKT'li parti varken başkası seçilirse program soruyor.
- **Reçete Kontrol:**
  - Renkli reçete rozetleri (kırmızı, yeşil, mor, turuncu).
  - SKT uyarısı.
  - Tek tıkla muadil karşılaştırması.
- **Yolda düzelen hatalar:**
  - Açık emanetler ana sayfada görünmüyordu.
  - "Gerektiğinde" talimatı çizelgeye uydurma "sabah 1" yazıyordu.
  - Satış listesi her istekte 500 satır döndürüyordu.
  - Önizlemede uydurma barkod görünüyordu.

### #219 ve #220: Kararlar talimata yazıldı
- Randevu hatırlatması yapılmayacak.
- Etiket programında varsayılan tema "Gündüz".

### #232: SGK A/B/C şeridi (sürüm 1.14.23)
- **Ne gösteriyor:** Ana sayfanın altında yalnızca yöneticiye görünür. Bugünkü ve bu ayki reçeteler A / B / C grubuna ayrılıyor; her grup için adet ve tutar var.
- **Gruplar:**
  - **A:** raporlu ilaç içeren reçete. Ya Reçete Kontrol'de "rapor var" işaretlenmiş ya da hastanın süresi dolmamış raporu satılan ilaçla eşleşiyor.
  - **B:** geri kalan reçeteler.
  - **C:** kan ürünü ve sıralı dağıtım kayıtlarda ayırt edilemiyor. Bu yüzden sayı yazılmıyor, "—" görünüyor.
- **Kaynak:** Şerit "kayıtlara göre (Medula değil)" diye işaretli. Medula'dan gelen reçetede tutar Medula'dan alınıyor.
- **Yolda düzelen test sorunu:** Testlerin ortak istek sayacı yüzünden GitHub'da rastgele "çok fazla istek" hatası çıkıyordu. Sayaç artık her testte sıfırlanıyor.

### #233: Sürüm 1.14.24
- **Bozuk tutarlar reddediliyor:** Tutar alanlarına boş değer, dizi ya da doğru/yanlış değeri gönderilirse kayıt reddediliyor. Eskiden 0 TL ya da 1 TL sayılabiliyordu. Bu alanlar:
  - hediye çeki ve özel sigorta tutarı,
  - veresiye ve sigorta tahsilatı,
  - kasa hareketi ve sayılan nakit.
- **Yazı alanları:** Yazı alanına nesne gönderilince "[object Object]" kaydedilmiyor.
- **Hata mesajları:** Tutarlar Türkçe yazılıyor (ör. "1.234,50 TL").
- **Hızlı satış düğmesi:** Hiçbir sayfada son satırın üstünü kapatmıyor.
- **Etiket programı:**
  - "Medula Çekim" düğmesi her temada görünüyor ve okunuyor.
  - Koyu temada "Kullanım Talimatı" ve "Neden Kullanılır" kutuları artık beyaz değil.

### #234: Telefon şifresiz bağlanır, demo kaldırıldı (sürüm 1.14.25)
- **Telefon nasıl bağlanıyor:**
  1. Telefon eczanenin Wi-Fi'sinde bilgisayarı buluyor ve 6 haneli bir kod gösteriyor.
  2. Bilgisayarda "Telefon bağlanmak istiyor" penceresi açılıyor. Kod aynıysa "İzin ver"e basılıyor.
  3. Telefon, bilgisayarda oturumu açık kişinin hesabıyla şifre sormadan açılıyor.
- **Güvenlik:**
  - Onay isteği yalnızca eczanenin kendi ağından gelebilir. İstek 10 dakika geçerli; aynı yerden en fazla 3 istek bekleyebilir.
  - Telefonun anahtarı sunucuda açık hâliyle değil, özet olarak tutuluyor.
  - Oturum süresi (8 saat) değişmedi. Süre dolunca telefon kendi anahtarıyla yeniden giriyor. Şifre isteyen işlemler yine şifre istiyor.
  - Şifre değişince, hesap kapatılınca ya da "Tüm oturumları kapat" denince telefonun yeniden onaylanması gerekiyor.
  - Bağlı telefonlar bilgisayarda "Açık oturumlarım" penceresinde görünüyor ve oradan kaldırılabiliyor.
  - Kullanıcı adı ve şifreyle giriş seçeneği hâlâ duruyor.
- **Demo kaldırıldı:**
  - Uygulamada "Demo ile dene" düğmesi yok.
  - Uygulama demo sunucusuna bağlanmıyor. Kayıtlı adres demoysa siliyor ve eczanenin bilgisayarını arıyor.
  - Demo sunucusunda telefon demo hesabıyla kendiliğinden girmiyor. Uygulama içindeyse eczane aramasına dönüyor; bu, şu anki TestFlight sürümünde de çalışıyor.
  - TestFlight derlemesi artık demoyla açılmıyor (yeni derlemeden itibaren).
- **Ek düzeltme:** GitHub'daki kod denetimi (ESLint) bir hata buldu. Benim test betiğim denetimin sonucunu yanlış okuyordu; betik düzeltildi.

### #235: Sürüm 1.14.26 (GitHub kontrollerini bekliyor)
- **Etiket programı:** İlk kurulum artık "Gündüz" temasıyla açılıyor. Eskiden profil ayarında sabit "Güneş" yazıyordu. Var olan profiller kendi temalarında kalıyor.
- **Web paneli:** Sistem sayfası ve kurulumdaki `surum.json` hep "v1.0.0" gösteriyordu. Artık gerçek sürüm görünüyor.
- **Yeni test:** Üç yerdeki sürümün aynı olduğunu denetliyor: `eczane_etiket/__init__.py`, `pyproject.toml` ve `web/package.json`.
- **Talimata eklenen kural:** Sürüm artırılırken web paketi de artırılacak.

---

## 3. Aynı gün başka oturumların yaptıkları

| PR | Ne |
|---|---|
| #221, #222 | Etiket: reçete yapıştırmada Medula başlıkları ilaç sayılmaz; gösterge paneli düzeltmeleri |
| #223 | Alış faturası: barkoddan ürün, otomatik tutar ve KDV, tedarikçi listesi (1.14.16) |
| #224 | Mal kabul: aynı fatura iki kez stoğa girmez |
| #225 | Kör kasa kapanışı ve SKT etiketi (1.14.17) |
| #226 | Dönem kilidi (1.14.18) |
| #227 | Hediye çeki (1.14.19) |
| #228 | Dövizli tahsilat ve özel sigorta (1.14.20) |
| #229 | Banka mutabakatı, ÜTS defteri, kargo etiketi (1.14.21) |
| #230 | Veresiye taksit planı (1.14.22) |
| #231 | Telefon bağlantısı: güvenlik duvarı izni ve bekleyen kayıt yoklaması |

---

## 4. Zamanlanmış turlar

- İki tur var; birlikte yaklaşık 1,5 saatte bir çalışıyorlar.
- Her tur:
  1. Bütün sayfaları üç rolle (yönetici, eczacı, kasiyer) tarıyor.
  2. Bütün kayıt uçlarına bozuk girdi gönderiyor.
  3. Yeni özelliklerin iş akışlarını baştan sona deniyor.
  4. Etiket programını her temada açıp bakıyor.
  5. Bulduğu hataları testle düzeltiyor.
- Bir tur bitmeden öteki gelirse yeni iş başlatmıyor, yarım işi bitiriyor.
- **Son tur (19:51 UTC) sonuçları:**
  - Bütün sayfalar hatasız açıldı.
  - 224 uca 2.912 bozuk istek gönderildi; sunucu hiç çökmedi.
  - Etiket programı 6 temada okunuyor.
  - 2 hata bulundu ve düzeltildi; ikisi de #235'te.

---

## 5. Test sayıları (son durum)

| Takım | Sonuç |
|---|---|
| Web birim testleri | 676 / 676 |
| Playwright (tarayıcı) | 69 / 69 |
| CSP ve lint (kod denetimi) | temiz |
| Telefon kabuğu | 18 / 18 |
| Python (etiket programı) | 405 / 405 |

Kural: Her düzeltmeye, düzeltme olmadan kırılan bir test eklendi. Hiçbir test atlanmadı ya da gevşetilmedi. Tek istisna eski demo testleri: demo kaldırıldığı için bilerek yeni davranışa göre yeniden yazıldı.

---

## 6. Denenemeyenler

- Gerçek Medula, İTS ve ÖKC bağlantısı. Kodda altyapı var ama gerçek bağlantı yok; "çalışıyor" denemez.
- Gerçek yazıcıdan etiket.
- Gerçek telefon ve gerçek eczane bilgisayarı. Telefonun şifresiz bağlanması yalnızca tarayıcı testinde denendi.
- Gerçek WhatsApp ve SMS gönderimi.
- `baslat.bat` ve Windows kurulum sihirbazı (yalnızca Windows'ta çalışıyor).

---

## 7. Açık kalanlar

- **Varsayılan tema:** Etiket programı "Gündüz" ile açılıyor. agy'nin "Eczam v3" temaları seçilebilir durumda. Sen "daha yeni bir arayüz olmalı" dedin, ama GitHub'da başka bir arayüz yok. Varsa senin bilgisayarında duruyor ve hiç gönderilmemiş.
- **Telefon tarafında bilinen eksikler:**
  - Bilgisayarın adresi değişirse telefonda bekleyen kayıtlar gönderilmeyebilir.
  - Android'de bildirim yok.
  - Eczam sunucusu yalnızca bilgisayarda biri oturum açmışken çalışıyor.
- **A/B/C şeridi:** Gerçek Medula verisiyle karşılaştırılmadı.
- **App Store incelemesi:** İnceleme ekibi uygulamayı demo hesabıyla deniyordu; o yol artık yok.

---

## 8. Senden beklenen

1. **Sürümleri yayınla:** GitHub → Releases → yeni sürüm.
   - Sırayla `v1.14.23`, `v1.14.24`, `v1.14.25`, `v1.14.26` oluştur.
   - Dal olarak `main` seç. Not kısmına CHANGELOG'daki ilgili bölümü yapıştır.
   - v1.14.26'yı #235 birleştikten sonra yayınla.
2. **Telefonu dene:**
   - Eczane bilgisayarında Eczam'ı güncelle.
   - Telefonu eczane Wi-Fi'sine bağla ve uygulamayı aç.
   - Kod çıkıyor mu, bilgisayarda "Telefon bağlanmak istiyor" penceresi açılıyor mu, bana yaz.
3. **Yeni TestFlight sürümünü başlat.** Şu anki sürüm açılışta önce demoya gidip sonra eczaneyi arıyor; yeni sürüm doğrudan eczaneyi arar.
4. **App Store incelemesi:** Göndermeden önce inceleme ekibinin uygulamayı nasıl deneyeceğine karar ver (ör. ekran kaydı ya da geçici bir inceleme sunucusu).
5. **A/B/C kontrolü:** Şeritteki sayıları Medula fatura dökümünle karşılaştır.
6. **Yeni arayüz:** agy'nin "daha yeni" bir arayüzü varsa bilgisayarından GitHub'a gönder ya da hangi klasörde olduğunu yaz.
