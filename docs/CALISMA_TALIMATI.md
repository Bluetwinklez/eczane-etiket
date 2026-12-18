# Eczam çalışma talimatı

Bu dosya, eczacının (proje sahibinin) bu projede yapay zekâ yardımcılarından istediklerini tek yerde toplar. Zamanlanmış turlar ve elle başlatılan turlar bu talimata göre çalışır.

## 1. Amaç

Eczam'ı (web paneli, telefon uygulaması, Medula/İTS bağlantısı) ve banko bilgisayarındaki **Eczane Etiket** programını (`eczane_etiket/`, Python/Tkinter) sürekli ve onay beklemeden geliştir. Her turda:

- hataları, eksikleri, güvenlik ve sistem açıklarını bul ve düzelt;
- var olan özellikleri iyileştir, işe yarar yeni özellikler ekle;
- tüm ayarları denetle (güvenli varsayılanlar, çalışan ayar ekranları);
- Medula ve İTS bağlantısını güçlendir;
- arayüzü (masaüstü ve telefon) gözle kontrol et, kusurları düzelt;
- başka eczane programları ve açık kaynak eczane projelerinden eksik ya da işe yarar fikirleri araştır, uygun olanları ekle.
- Eczane Etiket programına da bak: arayüzü çalıştırıp ekran görüntüsüyle kontrol et, hataları düzelt, işe yarar özellik ekle. Python testleri: `xvfb-run -a python -m pytest -q` (Tkinter gerekir). `baslat.bat` yalnızca Windows'ta çalışır; burada denenemez, bunu raporda söyle.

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

## 6. Eczacının verdiği kararlar

- Karekodlu satış stoğa iade edilirken kutuların karekodu okutulur. Karekod okunmuyorsa (yırtık, silik) iade nedeni yazılarak okutmadan geçilebilir; iade kaydında "[Karekod okunmadı]" notu kalır.
- İlaç bitiş hatırlatması (hazır metin dahil) SMS ve e-posta ile yalnızca ileti izni vermiş müşteriye gider. WhatsApp iletisini eczacı kendi telefonundan gönderir; izin şartı aranmaz.
- Eski etiket programı Python 3.11 ve üstünü ister; Python 3.10 desteklenmez (Pillow güvenlik açıkları).
- Renk ve tema (17 Aralık 2026: yeni üst menülü tasarım): web paneli ve telefon uygulamasında renk ve tema değiştirilebilir; yeni tasarım `eczam-is/tasarim` taslağına göre uygulanır. Okunurluk (kontrast) testleri her zaman geçmeli.
- Randevu hatırlatması (9 Aralık 2026): istenmiyor, yapılmayacak. İlaç bitiş hatırlatması (Hatırlatmalar sayfası) yeterli.
- Rakip ürün adları (9 Aralık 2026): başka firmaların ürün adları kodda, yorumlarda, testlerde ve belgelerde kullanılmaz; yerine nötr adlar yazılır ("banko tahtası", "4 bölmeli doz çizelgesi", "durum şeridi", "eski eczane programı").
- Etiket programında varsayılan tema (9 Aralık 2026): "☀️ Gündüz" (`light`) kalır. Değiştirilmez; "Eczam v3" temaları seçilebilir olarak durur.

## 7. Açık sorular (eczacının kararı)


## 8. Biten adımlar (zamanlayıcı komutundaki "yapılacaklar" listesine ek)

Zamanlayıcı komutu bulutta sabit duruyor; aşağıdakiler ondan sonra bitti. **Yeniden yapma.**

- **1.14.52 (18 Aralık)** — Mobil asistanın yazma alanı, rapor kartları ve takip soruları yenilendi. Eksik faturalar ve dövizler ayrı gösteriliyor. Yerel özetler dış hizmete yalnızca kullanıcı yorum istediğinde ve onayladığında gönderiliyor.
- **1.14.51 (18 Aralık):** Üst menü, ana sayfa, stok, hızlı satış ve gelen fatura ekranları yenilendi. Fatura listesi, arşiv araması, alış grafikleri, depo ekstresi takibi ve tedarikçi ödemeleri geliştirildi. Telefonda karekodla eşleştirme, kalıcı fatura taslağı ve birden fazla telefonla raf sayımı eklendi. Sayım bilgisayardan izlenebiliyor ve stok yetkili onayıyla güncelleniyor. Veri taşımaya kaynak seçimi, önizleme ve mevcut stoku koruma seçeneği eklendi. Ayrıntı CHANGELOG'da.
- **1.14.50 (17 Aralık):** Fatura tablosuna geri alma, toplu düzenleme, kopyalama ve yapıştırma eklendi. Kontrol sırasında ilgili belge satırı işaretlenebiliyor ve hatalar arasında geçilebiliyor. Çoklu belge yükleme ekranında sayfalar taslak açılmadan önce gruplanabiliyor, başarısız belgeler ayrı ayrı yeniden denenebiliyor. Yapay zekâyla fatura okuma için şubeye özel kalıcı izin eklendi, gönderim öncesinde kişisel bilgiler gizleniyor. Telefonun fatura tarama ekranı kalıcı izni gösteriyor. Ayrıntı CHANGELOG'da.
- **1.14.49 (17 Aralık):** Açılış, satış özeti ve ürün araması hızlandırıldı, otomatik yedekleme arka plana alındı. Faturalarda kısmi teslimat, ürün eşleştirme, özgün belge saklama, depo ekstresi karşılaştırma, ay sonu alış raporu ve bildirimler geliştirildi. Telefonda karekodlu raf sayımı eklendi ve dar ekrandaki düğmeler düzeltildi. Etiket programında ilaç araması ve seçimi hızlandırıldı. Güncelleme sonrası sürüm notları gösteriliyor. Ayrıntı CHANGELOG'da.
- **1.14.48 (16 Aralık):** Bağımlılıklar ve iç düzeltmeler. Ayrıntı CHANGELOG'da.
- **1.14.47 (15 Aralık):** Fatura şartnamesi mevcut uygulamayla karşılaştırıldı ve eksikler iş paketlerine ayrıldı. Web panelindeki eksik İngilizce çeviriler eklendi ve bağımlılıklar güncellendi. Ayrıntı CHANGELOG'da.
- **1.14.46 (14 Aralık):** 1.14.45'ten sonraki 36 PR'ı (#333–#368) toplayan sürüm: yerel OCR'da alt satır bilgileri (toplam, fatura no, tarih, VKN, parti, SKT, barkod), ay/yıl SKT, yüzde oranları, M.F. ve satıcı adı; web faturada satır bölme/birleştirme, Enter gezintisi, miadı geçmiş SKT bayrağı; telefonda kalem düzenleme/ekleme/silme, onay ve stoğa alma; etiket programında önizleme, A4 hasta çizelgesi ve taslak koruma; kayıt uçlarında bozuk gövde reddi. Ayrıntı CHANGELOG'da.
- **1.14.45 (12 Aralık):** web faturada yan fotoğraf önizlemesi, OCR'da parti/SKT ve etiketli toplamlar, barkod kontrol hanesi, XML faturada parti/SKT'nin stoğa taşınması, mükerrer fatura denetimi; etiket ölçüleri reçete algılamasından ayrıldı. Ayrıntı CHANGELOG'da.
- **1.14.44 (12 Aralık):** telefonda fotoğraf döndürme/sıralama ve kalite uyarısı, yerel OCR ile okuma, kuruş farkı ve yüzde 15 fiyat artışı uyarısı, aynı ETTN ile mükerrer kayıt engeli; A4 çizelgede tekrarlanan başlıklar. Ayrıntı CHANGELOG'da.
- **1.14.43 (11 Aralık):** Sağ alttaki sohbet `web/public/js/asistanPenceresi.js` ve `web/public/css/asistan-pencere.css` içinde. `web/server/routes/asistan.js`, `asistan/pencere.js` ve `asistan/aracKaydi.js` sohbeti ve yetkiye göre araç listesini yönetir. `asistan/yazanAraclar.js` fatura, ürün, sipariş ve görev işleyicilerini kullanır. `asistan/aracAkisi.js` onayı kullanıcıya, oturuma ve şubeye bağlar, yetkiyi ve kayıt değişikliklerini yeniden denetler. Toplu onayda çakışma olursa değişiklikler ve başarılı işlem kayıtları birlikte geri alınır. Ortak ürün kataloğu birden fazla şube varken sohbetten değiştirilemez. `kisiselVeriMaske.js` sohbet ve araç çıktılarındaki kişisel bilgileri gizler. `oneriler.js` ve `stokAnaliz.js` asistan özetlerinde müşteri, reçete, sigorta ve veresiye bağlantılı satışları dışarıda bırakır. Asistanın stok önerisi okuması kampanya kapatmamalı. Onay rotalarında test isteğinin `Origin` değeri uygulamayla aynı olmalı. Sohbet ve onay testleri gerçek Claude yerine sahte yanıt kullanır (`web/tests/asistan-pencere.test.js`, `asistan-onay.test.js`, `arac-kaydi.test.js`, `web/e2e/asistan-pencere.spec.js`, `asistan-onay.spec.js`). Program içi pencereler `web/public/js/ui.js` içindeki `UI.onay`, `UI.bilgi` ve `UI.sor` ile açılır. Sonucu beklemek için `await` kullan. Sayfa geçişi veya ekran kilidi pencereyi kaldırınca işlem iptal olur (`web/tests/uyari-kutusu-yok.test.js`, `transfer-emanet-iade-senaryo.test.js`, `web/e2e/uyari-penceresi.spec.js`). Açılış, mobil görünüm, sayfa geçişi ve genel tarama için `web/e2e/ana-sayfa.spec.js`, `mobil.spec.js`, `sekme-gecis.spec.js` ve `tam-tarama.spec.js` de güncellendi. Önceki sürümden devreden kurallar geçerli. Ağır okumaları `web/server/agirIs.js`, dosya tabanlı veritabanında `agirIsci.js` işçisine gönderir. Bellekteki veritabanında veya açık işlem varsa aynı bağlantıyla ana iş parçacığında okur (`web/tests/agir-is.test.js`, `paralel-istek.test.js`). Veri değişiminden hemen sonra bildirim testlerinde `?taze=1` kullan (`bildirim-merkezi.test.js`, `bildirim-onbellek.test.js`). Yavaş istek kaydı `web/server/yavasIstek.js` içinde tutulur ve gerçek istek adresi yerine rota kalıbını kaydeder (`yavas-istek.test.js`).
- **1.14.42 (11 Aralık):** Hız ve donma düzeltmeleri `web/server/db.js`, `oturumDeposu.js`, `routes/raporlar.js`, `oneriler.js`, `mevsimsel.js` ve stok analizi modüllerinde. Stok analizi, fatura dışa aktarımı ve yedek indirme için `agirIs.js` işleri sıraya alır, `agirIsci.js` dosya tabanlı veritabanını salt okunur açar. Bellekteki veritabanı veya açık işlem varsa okuma aynı bağlantıda, ana iş parçacığında yapılır. Eşzamanlılık testi için dosya tabanlı veritabanı kullan (`web/tests/agir-is.test.js`, `paralel-istek.test.js`, `rapor-hiz.test.js`, `oneri-hiz.test.js`). Bildirim merkezi (`routes/bildirimMerkezi.js`, `web/public/js/bildirimMerkezi.js`) sonucu 60 saniye saklar. Veri değişiminden hemen sonraki bildirim testlerinde `?taze=1` kullan (`bildirim-merkezi.test.js`, `bildirim-onbellek.test.js`). Sistem ölçümleri `olcum.js`, ayrı yavaş istek kaydı `yavasIstek.js` ve ekran `web/public/js/views/sistem.js` içinde. Yavaş istek kaydı istek adresindeki gerçek değerler yerine rota kalıbını kullanır (`sistem-hiz-testi.test.js`, `sistem-olcum-saglik.test.js`, `yavas-istek.test.js`, `web/e2e/bellek.spec.js`). Güncelleme yedeği için `guncelleme-yedegi.js` kullan. Veritabanının ana dosyasını tek başına kopyalamak WAL'daki son kayıtları kaçırabilir (`web/tests/guncelleme-yedegi.test.js`, `db-wal.test.js`). Veri taşıma `veriOkuyucu.js`, `csvIceAktar.js`, `veriTasima.js` ve `routes/veriTasima.js` içinde. Kuru çalıştırma yazmaz, yedek hatasında aktarım başlamaz, geri alma sonradan değişen kayıtları ve mali hareketleri korur (`veri-tasima.test.js`, `veri-tasima-guven.test.js`, `veri-tasima-rapor.test.js`). Ayar aktarımı `ayarDenetimi.js` izin listesine ve `routes/sistem.js` içindeki ön izleme adımına bağlıdır. Görünüm `web/public/css/tasarim.css` ve `web/public/js/hafifKip.js` üzerinden yönetilir (`web/tests/ay2-ayarlari.test.js`, `ay3-ayarlari.test.js`, `tasarim.test.js`). `app.js` sayfa betiklerini ilk ziyarette yükler, taslakları ve süren işleri kendi sayfasına bağlar. Saklama sınırı altıdır, sınır dolduğunda boşta sayfa atılır veya saklı sayfayla yer değiştirilir (`sayfa-betikleri.test.js`, `sekme-gecis.test.js`, `web/e2e/sekme-gecis.spec.js`). `komutPaleti.js` ve `server/asistan/aracAkisi.js` araç ön izleme ve onayını yürütür. Onay kullanıcıya, girdiye ve şubeye bağlıdır (`web/tests/arac-kaydi.test.js`, `web/e2e/komut-paleti.spec.js`). Etiket için `eczane_etiket/main.py`, `medula_watcher.py`, `label_pdf.py`, `theme.py` ve `history.py` değişti. Yazdırmadan önce bekleyen ön izleme tamamlanır. Pano sıra numarası alınamazsa eski okuma yolu kullanılır, okuma başarısızsa yeniden denenir. Geçmiş yıllık arşivlerle birlikte okunur (`tests/test_onizleme_gecikme.py`, `test_medula_auto_integration.py`, `test_ac_tok_rozeti.py`, `test_label_pdf.py`, `test_tema_kontrast.py`, `test_history.py`).
- **1.14.39 (10 Aralık tur):** depo ekstresi Excel (.xlsx/.xls) olarak da okunur: `POST /api/faturalar/ekstre-karsilastir` `dosya_base64` + `dosya_adi` kabul eder, `veriOkuyucu.dosyadanTablolar` kullanır; Excel tarih sayısı çevrilir (`depoEkstre.excelTarihi`). Test: `tests/depo-ekstre.test.js`, `e2e/depo-ekstre.spec.js`.
- **1.14.41 (10 Aralık, masaüstü oturumu):** Yarım işi olan sayfa saklanır (`app.js`: `sayfayiBirak`, `sayfaIsleriniIzle`; `fetch` ve `XMLHttpRequest` sayılır, doldurulan form sayfayı "kirli" yapar; saklı sayfa `#sakli-sayfalar` gizli kutusunda durur, en çok 5). Test: `e2e/sayfa-saklama.spec.js` (Playwright `fill` güvenilir olay üretmez; `pressSequentially` kullan).
- **1.14.40 (10 Aralık tur):** Tedarikçiler sayfası telefonda kart olur (`tedarikciler.js` tablosu `ek-tablo` sınıfı ve `data-et` etiketleri; düğmeler ekranın içinde kalır). Test: `e2e/tedarikci-telefon.spec.js`. Kısmi teslim akışı baştan sona denendi, sorun çıkmadı.
- **1.14.38 (10 Aralık tur):** ekstre karşılaştırma tabloları telefonda kart (`.ek-tablo`, style.css; `data-et` sütun etiketi). Test: `e2e/depo-ekstre.spec.js` (390 px: düğme ve tutarlar ekran içinde).
- **1.14.37 (10 Aralık tur):** `POST /api/faturalar/elle` isteğe bağlı üst bilgi alır (tedarikçi, no, tarih, toplam, belge tipi; aynı no 409 `mukerrer`); ekstre karşılaştırmasında "Elle gir". Bozuk girdi taraması: 226 uç, 2.938 istek, 5xx yok.
- **1.14.36 (10 Aralık tur):** depo ekstresi karşılaştırma (`web/server/depoEkstre.js`, `POST /api/faturalar/ekstre-karsilastir`, Alış Faturaları > "Ekstre karşılaştır"; veri kaydetmez). Test: `tests/depo-ekstre.test.js`, `e2e/depo-ekstre.spec.js`.
- **1.14.35 (10 Aralık tur):** etiket programında önizleme yüksekliği sağ sütuna göre (`App._fit_preview_height`, 5–13 satır); 1366×768 ekranda "Son Yazdırılanlar" görünür. Test: `tests/test_kisa_ekran.py`.
- **1.14.34 (10 Aralık tur):** `POST /api/faturalar/:id/tedarikci-hesabina-isle`: fiyat farkı faturası tedarikçi cari hesabına fatura hareketi olur (VKN ile ya da seçilen tedarikçi; `faturalar.tedarikci_hareket_id` ile bir kez). Test: `tests/fatura-fiyat-farki.test.js`, `e2e/fatura-fiyat-farki.spec.js`.
- **1.14.33 (10 Aralık tur):** fiyat farkı faturası (`belge_tipi = fiyat_farki`): stoğa alınmaz (409 `fiyat_farki_faturasi`), son alış fiyatına katılmaz, toplama eklenir. Test: `tests/fatura-fiyat-farki.test.js`. Sıradaki adım: fiyat farkı faturasını tek tıkla tedarikçi hesabına işlemek.
- **1.14.32 (10 Aralık tur):** telefonda Fatura Tara listesinde iade rozeti ve "önceki faturadan" (hafıza) rozeti; `GET /api/faturalar?limit=`, `hafiza_kalem`. Test: `e2e/mobil.spec.js`, `tests/bildirim-fatura.test.js`.
- **1.14.31 (10 Aralık tur):** ana sayfada onay bekleyen (en eski 3) ve okunamayan (2) fatura kartları; `GET /api/faturalar?durum=onay_bekleyen`; adreste sorgu (`#faturalar?durum=hata`, `ctx.sorgu`) ile süzülmüş liste, tarih sınırsız. Test: `e2e/fatura-ana-sayfa.spec.js`, `tests/bildirim-fatura.test.js`.
- **1.14.30 (10 Aralık):** bildirim merkezinde alış faturası uyarıları (`fatura_okunamadi`, `fatura_onay_bekliyor`, `fatura_stoga_alinmadi`; testi `tests/bildirim-fatura.test.js`), SGK dönem sayfalarında dar ay seçici (`.ay-secici`) ve var olan rozet sınıfı (`e2e/sgk-gorunum.spec.js`). Bilgisayardaki oturumda yarım kalan tur 3 burada yeniden yapıldı.
- **1.14.29 (10 Aralık saatlik tur 2, bu bilgisayardan):** tam tarama (3 rol, hata yok), bozuk girdi (201 uç, 10.182 istek, gerçek 5xx yok), etiket programı 12 tema × 11 pencere hatasız. Ürün adı hafızası: tablo `fatura_urun_hafizasi` (tedarikci_anahtar `v:VKN` ya da `a:ad`, urun_anahtar `b:barkod` ya da `a:ad`, Türkçe küçük harf), `fatura_kalemleri.ilac_kaynak` ('barkod' | 'elle' | 'hafiza'); elle bağlama (`PUT /:id/kalem/:sira/ilac` ya da kaydederken gönderilen `ilac_id`) öğretir, `ilac_id: null` unutturur. Ekran hafızadan gelen satırın `ilac_id`'sini göndermez (sunucu yeniden kurar). Katalog rozeti ürün adının altında. Test: `tests/fatura-hafiza.test.js`, `e2e/fatura-hafiza.spec.js`.
- **1.14.28 (10 Aralık saatlik tur, bu bilgisayardan):** tam tarama (3 rol, 138 sayfa görüntüsü, hata yok), etiket programında 12 temada 11 pencere (132 açılış, hata yok; bu oturum masaüstü görüntüsü alamıyor). İade faturası: `faturalar.belge_tipi` ('alis' | 'iade'; e-Fatura `InvoiceTypeCode` IADE), iade faturası stoğa alınmaz (`/:id/mal-kabul-onizleme` ve `POST /api/mal-kabul` 409 `kod: iade_faturasi`), `?tip=` süzgeci, `/ozet` ve `/aylik` net (iade düşer; `iade_adet`, `iade_toplam`), Excel "Belge Tipi", muhasebe paketinde "İade faturası", depo karşılaştırması ve son alış iadeyi saymaz. Test: `tests/fatura-iade.test.js`, `e2e/fatura-iade.spec.js`. Giderler tarih süzgeci etiketli ve bu ayla açılır (`e2e/giderler.spec.js`). Not: `e2e/web.spec.js` "Veri Taşıma" testi 5 sn sınırına yakın (yoğun makinede kırılabilir).
- **1.14.27 (10 Aralık turu, bu bilgisayardan):** tam tarama (3 rol, bütün sayfalar), bozuk girdi taraması (201 uç, 10.156 istek, gerçek 5xx yok). Alış faturasında vade tarihi (`faturalar.vade_tarihi`; e-Fatura `PaymentMeans`/`PaymentTerms` → `PaymentDueDate`; mal kabulde cari hareketin vadesi faturadakiyle; `GET /api/faturalar/:id` → `cari`). Testler `tests/fatura-vade.test.js`, `e2e/fatura-vade.spec.js`. Etiket: güvenlik sınıfı sözcük başında eşleşir, toplu reçetede her çift bir kez (`data.batch_safety_warnings`), iki kan sulandırıcı uyarısı. `staff.py`, şablon ve ilaç listesi JSON okumaları incelendi: biçim denetimi zaten var.
- **1.14.26 (9 Aralık gece turu):** tam tarama (3 rol, bütün sayfalar), bozuk girdi taraması (224 uç, 2.912 istek, 5xx yok), etiket programı 6 temada. Düzeltilen: yeni profil "Güneş" yerine "Gündüz" teması; Sistem sayfası "v1.0.0" yerine gerçek sürüm. **Sürüm artırırken `web/package.json` ve `web/package-lock.json` da artırılır** (`tests/surum.test.js` denetler).
- **1.14.25 (9 Aralık gece):** telefon şifresiz eşleştirme (`web/server/mobilEslesme.js`, `routes/mobilEslesme.js`, `POST /api/auth/cihaz-giris`, tablo `mobil_cihazlar`; bilgisayarda `js/telefonEslesme.js`), demo telefon uygulamasından kaldırıldı (eczacının isteği). Demo sunucusu (`render.yaml`, `server/demo.js`) web sitesi için duruyor; telefon ona bağlanmaz.
- **1.14.24 (9 Aralık akşam turu):** tutar alanlarında bozuk girdi reddi (`web/server/girdi.js`), yüzen düğme sayfa sonunu örtmez, etiket programında "Medula Çekim" düğmesi ve koyu temada talimat kutuları okunur. agy'nin "Eczam v3" işi (`0a3ee8a`) ve v15 istemindeki bütün maddeler daha önce bitti (#215–#218, #232); yeniden yapma.
- **Alış Faturaları, adım e (onaydan önce kontrol listesi):** #201. Satır toplamları, KDV oranı, aynı numaralı fatura, kataloga bağlanmayan ürün (ada göre öneri, tek tıkla bağlama), fiyat değişimi. Sunucu da denetler. Stoğa alınmış fatura düzenlenemez; "Stoğa al" pasif görünür (adım f'nin bir parçası).
- **Reçete Kontrol, adım a (Medula'dan doldurma):** `POST /api/recete-kontrol/medula-doldur`. Önce `medula_receteler`'e, bulunamazsa bağlantı hazırsa son 1–7 günün Medula sorgusuna bakar. Testi: `tests/recete-medula.test.js`.
- **Reçete Kontrol, adım b (SUT EK-4/D, EK-4/F):** #202 (`web/server/sutEslesme.js`).
- **Reçete Kontrol, adım c (başvuru sayfaları):** `recete_basvuru` tablosu, `/api/recete-kontrol/basvuru`. Medula uyarıları ve branş–rapor listesi, hazır kayıtlar "doğrulanmadı", Medula kod numaraları kasten boş.

- **Reçete Kontrol, adım e (ekip):** Görevlerde etiketler (SGK ret, Rapor bitiyor, Eksik ilaç, Doktor aranacak, Veresiye, Acil; `gorevler.etiketler`, `?etiket=` süzgeci) ve "Bu reçeteden görev oluştur" (`POST /api/recete-kontrol/:id/gorev`).

- **Alış Faturaları, adım f (kısmen):** tedarikçi bazında aylık toplam (`GET /api/faturalar/aylik?yil=`, Faturalar sayfasında kart) ve ayrıntıda klavye kısayolları (Ctrl+S, Ctrl+Enter, Alt+N, Esc).

- **Reçete Kontrol, adım d (çapraz satış):** `capraz_satis_kurallari` (öner/kaçın; tetik: tanı, etken madde, şikâyet, kronik hastalık), `/api/capraz-satis` (oneri, secenekler, kurallar). Yalnızca katalogdaki reçetesiz ürünler önerilir; kaçınma kuralları ve `etkilesimler` ürünü "kaçınılacak" listesine alır. Reçete sonucunda öneriler, Reçete Kontrol'de "Reçetesiz müşteri için öneri" formu ve kural ekranı. 16 hazır kural "doğrulanmadı".

- **Alış Faturaları, adım f (tamam):** telefon uygulamasının "Fatura Tara" ekranında PDF yükleme (pdf.js, en fazla 6 sayfa), son faturalarda küçük resim ve dokununca tam ekran görüntüleyici (sayfa, büyüt, döndür). `sw.js` önbelleği v50.

- **Stok Analizi, fikir 1 ve 5:** "🛒 Sipariş önerisi" (`GET /api/stok-analizi/siparis-onerisi`; Siparişler'deki otomatik sipariş penceresi bu ürünlerle açılır, hedef 7/14/30/60 gün) ve ana sayfa "Yapılacaklar"da stok durumu satırı (`GET /api/stok-analizi/ozet`, iki ana sayfa görünümünde de).

- **Stok Analizi, fikir 2 ve 3:** geçen yılın aynı dönemi (`gecen_yil_adet`, "Geçen yıl daha çok" etiketi ve kartı, Excel sütunları) ve "Kategori / Tedarikçi" sekmesi (tedarikçi = ürünün bu şubede en son alındığı depo; Excel'de iki sayfa).

- **Stok Analizi, fikir 4:** bildirim merkezinde "Bu hafta yeni stok uyarısı" (`server/stokHaftalik.js`; haftada bir analiz alınır, önceki haftayla karşılaştırılır, `stok_haftalik:<şube>` ayarında saklanır). Stok Analizi fikir listesi tamam.

- **Reçete Kontrol, adım f:** "Medula reçetelerini otomatik kontrol et" genel kontrolü (`medula_otomatik`, varsayılan kapalı). Yalnızca canlı Medula eşitlemesinden sonra çalışır (`kamu/medula.js` → `medulaReceteleriniKontrolEt`); kontrol edilmiş reçeteyi atlar, bekleyen kaydı doldurur. Canlı Medula'da denenmedi.

- **Etiket programı incelemesi:** `diagnostics.py` incelendi, sorun bulunmadı. `translator.py` düzeltildi (1.14.10): doz `clinical.parse_daily_dose` ile, sözcükler `tr_fold` ile tam sözcük olarak.

- **İlaç Rehberi küçük ekranda ve her temada (1.14.11, #213):** alttaki uyarı her boyutta görünür, Hesaplar sekmesi kaydırılır, küçük ekranda pencere taşmaz; tüm temalarda ekran görüntüsüyle bakıldı. Aynı PR'da `admin_panel.py`, `drug_api.py`, `stats.py`, `stock.py` düzeltmeleri ve 8 web ucunda tür denetimi.

- **Transfer, emanet, depoya iade (1.14.12, #214):** stok denetimi işlem içinde, iptal edilen transfer stok eklemez, aynı depo iade belgesi iki kez işlenmez. Etiket: `backup.py`, `receipt_pdf.py`, `z_report.py` güvenli yazma, `pricing.py` kuruş yuvarlama.
- **Veresiye, çek/senet, kasa kapanışı, satış iadesi (1.14.13):** veresiye tahsilatında `istek_id` (`cari_hareketler.tahsilat_istek_id`, tekrar gönderimde tek kayıt); çek/senet durumu yalnızca portföyden değişir; kapanıştan sonraki fark `kapanis_farki` ile görünür; satış iadesi ödenen tutarı kuruşu kuruşuna satırlara paylaştırır. Etiket: `jsonutil.write_json` güvenli yazma, `data.py` doz ızgarası (2x1,5), `history.py` bitiş günü, `profiles.py`, `label_pdf.py` uzun sözcük.

- **9 Aralık 2026 gece turu (#215–#218):** `main` yeşile döndü (doğrudan gönderilen v15 commit'lerinin kırdığı 1 birim ve 7 Playwright testi). Ana sayfa (`gosterge.js`) yeniden yazıldı: Medula/İTS durumu `hazir`/mod'a göre, satış kartı gerçek alanlarla (`/api/satislar` artık `limit` ve `kalem_sayisi`), günün özeti, kasiyere yetkisiz istek yok, F5/F10 yakalanmaz, `/api/emanetler` `{ emanetler }` biçimi okunur. Tur 3 (1.14.13) ve geçmiş dosyasında alan türü düzeltmesi birleşti. Rakip adları silindi, `titan_dark` → `oled_dark` (`THEME_ALIASES`). Etiket 1.14.14: doz çizelgesi PDF'e ve önizlemeye basılır, `theme.okunurluk_duzelt` her temada yazı/zemin kontrastını ≥4,5 tutar, varsayılan tema `light` (eczacı Gündüz dedi). Web görünüm: gece/klasik kontrast taraması `e2e/gorunum.spec.js`, renk seçeneği kaldırıldı, <1440 px çekmece. Yeni: ana sayfadan hızlı satış (`sessionStorage` `eczam-satisa-ekle`), kullanım etiketinde doz çizelgesi ve F10, kasada para üstü, emanet WhatsApp/SMS, yakın SKT'li parti uyarısı, Reçete Kontrol renk rozeti / SKT uyarısı / muadil.
  - Yapılmayanlar: randevu hatırlatması (eczacı vazgeçti, 9 Aralık 2026). İlaç bitiş hatırlatması zaten var (Hatırlatmalar).

- **Etiket: `prescription_parser.py` ve `dashboard.py` incelemesi (bu bilgisayardan):** Medula başlık satırları ("Doktor Adı Soyadı:", "Hasta T.C. Kimlik No:", doğum tarihi, telefon, adres, rapor no…) artık ilaç sayılmıyor, "Tanılar:" tanı olarak okunuyor. Gösterge panelinde yazı renkleri `theme.okunur_vurgu` ile her temada ≥4,5 kontrast. `medula_watcher.py` 1.14.10 öncesinde incelendi.

- **Alış Faturaları, elle giriş (1.14.16, bu bilgisayardan):** barkoddan ürün ve son alış (`GET /api/faturalar/yardim/urun`), ada göre katalog (`/yardim/urun-ara`), tedarikçi listesi ve VKN (`/yardim/tedarikciler`), tutar/KDV otomatik hesap, "Toplamları satırlardan doldur", aralık dışı yüklenen fatura uyarısı (`/ozet` → `aralik_disi`), stoktaki ya da okunan fatura silinemez. Testler: `tests/fatura-elle-yardim.test.js`, `e2e/fatura-elle-giris.spec.js`.

- **Mal kabul mükerrer fatura, kör kasa kapanışı, SKT etiketi (1.14.17, bu bilgisayardan):** siparişsiz aynı fatura no 409 `mukerrer` (`mukerrer_onay` ile geçer); `isletme_ayarlari.kor_kapanis` (kasiyere `/ozet` tutarsız, `/x-raporu` 403, geçmişte `_sistem`/`fark` yok); Raf Etiketleri'nde SKT etiketi. Rakip programlarla karşılaştırmada çıkan diğer eksikler: dövizli tahsilat, özel/tamamlayıcı sigorta reçetesi, banka mutabakatı, ÜTS.
- **Dönem kilidi (1.14.18, bu bilgisayardan):** `server/donemKilidi.js`, ayar `donem_kilidi`, `GET/PUT /api/ayarlar/donem-kilidi`; giderler, tedarikçi hareketleri, alış iadesi, çek/senet, alış faturası PUT/DELETE kilitli günde 409. Muhasebe ekranında düğme.
- **Hediye çeki (1.14.19, bu bilgisayardan):** `server/hediyeCeki.js`, `routes/hediyeCekleri.js`, tablolar `hediye_cekleri`, `hediye_ceki_hareketleri`, `satislar.hediye_ceki_id/hediye_ceki_tutari`, `iadeler.hediye_ceki_tutari`. Kural: satış cirosu tam; kasa beklentisi (nakit/kart) çekle ödenen kadar az; çek satışı ciro değil, kasaya girer. Kasa kapanışı (`gununOzeti`), muhasebe `kasaHesapla`, `muhasebePaketi`, ÖKC ödeme listesi aynı kurala göre. Test: `tests/hediye-ceki.test.js`, `e2e/hediye-ceki.spec.js`.
- **Döviz ve özel sigorta (1.14.20, bu bilgisayardan):** `server/doviz.js` (kurlar `ayarlar.doviz_kurlari`, TCMB efektif alış), `server/ozelSigorta.js`, `routes/ozelSigorta.js`, tablolar `sigorta_kurumlari`, `sigorta_tahsilatlari`, sütunlar `satislar.sigorta_kurum_id/sigorta_tutari/sigorta_provizyon/doviz_cinsi/doviz_tutari/doviz_kuru`, `iadeler.sigorta_tutari`. Kural: kurum payı ciro ama kasaya girmez (alacak); dövizin TL karşılığı TL kasasından düşülür, döviz ayrı beklenir. Test: `tests/doviz-ozel-sigorta.test.js`, `e2e/doviz-ozel-sigorta.spec.js`.
- **Banka mutabakatı ve ÜTS (1.14.21, bu bilgisayardan):** `server/bankaEkstre.js` (CSV/TXT ayrıştırma), `server/bankaMutabakat.js` (adaylar, otomatik eşleştirme; POS günü `muhasebe.kasaHesapla` kart sütunundan), `routes/banka.js`, tablolar `banka_hesaplari`, `banka_hareketleri` (UNIQUE hesap_id+anahtar). ÜTS: `routes/uts.js`, tablo `uts_bildirimleri`; bekleyen = urun_tipi medikal satış kalemi − iade, kaydı olmayan. Test: `tests/banka-mutabakati.test.js`, `tests/uts-defteri.test.js`, e2e aynı adlarla.
- **Kargo etiketi (1.14.21, etiket programı):** `eczane_etiket/cargo_label.py` (PDF, doğrulama, gönderen hafızası `kargo_gonderen.json`), `cargo_ui.py` (pencere), `main.py` Dosya menüsü ve komut paleti. Test: `tests/test_cargo_label.py`, `tests/test_cargo_ui.py`.
- **Veresiye taksit planı (1.14.22):** `server/odemePlani.js` (taksit bölme, ay ekleme, ödeme dağıtımı), `routes/veresiye.js` (`GET /planlar`, `POST /:musteriId/plan`, `DELETE /plan/:id`; kurma/iptal admin-eczacı), tablolar `odeme_planlari`, `odeme_plani_taksitleri`. Ödenen = plandan sonraki (id > baslangic_hareket_id) tahsilat + iade. Bildirim kodu `taksit_gecikmis`. Test: `tests/odeme-plani.test.js`, `e2e/odeme-plani.spec.js`.

- **SGK A/B/C şeridi (1.14.23):** eczacı "A B C kuralına göre belirle" dedi. `web/server/sgkGruplari.js`, `GET /api/satislar/sgk-gruplari` (yönetici). A = raporlu (Reçete Kontrol `rapor.var` ya da süresi içindeki `hasta_raporlari` ilaç adı eşleşmesi), B = diğer, C = null (yatan hasta, kan ürünü, sıralı dağıtım bilgisi kayıtlarda yok). Medula kaydı olan reçetede tutar `medula_receteler.toplam`. Kural kaynağı kodda; doğrulanmadı, eczacı Medula dökümüyle karşılaştırmalı.

Sıradaki: kısmi teslim senaryoları, müşteri/sadakat puanı (web); her turun tam taraması. (`stats.py` incelendi: yüzde ekleri "%50'si", 20 işlemden azla yoğun saat önerisi yok, ilaç adları yazım farkı gözetmeden sayılır.)

## 9. Bu bilgisayardan da çalışılıyor

Eczacının bilgisayarındaki yerel oturum da aynı dalda çalışıyor ve sürümleri (GitHub Releases) oradan yayınlıyor. Dalda senin yapmadığın commit görürsen ezmeden önce ne olduğuna bak; açık PR'ı birleşmeden dalı zorla değiştirme.
