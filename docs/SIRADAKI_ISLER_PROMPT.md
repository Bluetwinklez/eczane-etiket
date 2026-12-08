# Eczam — Sıradaki İşler (yapay zeka yardımcısına verilecek komut)

Aşağıdaki metnin tamamını kopyalayıp yeni bir oturuma ya da başka bir yardımcıya ver.

---

## Görev

`Bluetwinklez/eczane-etiket` deposundaki **Eczam** eczane programını geliştirmeye devam et. Onay beklemeden çalış, ama hata yapma: her değişikliği test et.

Proje iki parçadan oluşur ve her turda ikisine de bakılmalıdır:

1. **Eczam web paneli, telefon uygulaması, Medula ve İTS.** Klasörler: `web/` (Node/Express 5 + `node:sqlite`) ve `mobil-uygulama/` (Capacitor).
2. **Eczane Etiket masaüstü etiket programı.** Klasör: `eczane_etiket/` (Python/Tkinter). `baslat.bat` ile ya da `Eczam-Kurulum.exe` ile kurulur.

**İlk iş:** `git fetch origin main` yap ve `docs/CALISMA_TALIMATI.md` dosyasını oku. Bu, sahibinin talimat dosyasıdır; bu komutla çelişirse o kazanır. Ardından `docs/OTURUM_OZETI_2026-12-08.md` dosyasını oku; şimdiye kadar yapılanlar orada.

Şu anki durum:
- `main` dalında #199'a kadar her şey birleşti.
- Etiket programı **v1.14.3**.
- Yerel testler: web 573, Playwright 25, CSP 1, mobil 24, Python 305; npm audit 0.

---

## Değişmez kurallar

**Görünüm ve özellikler**
- Canlı temalar ve yeni görünüm **yalnızca etiket programı içindir**. Eczam web panelinin ve telefon uygulamasının renk, tema ve görünümünü değiştirme (`web/public/css`, `tema-mavi.css`, `cam.css`, mobil CSS).
  - Bozuk bir yerleşimi düzeltebilirsin.
  - Yeni web ekranları yalnızca mevcut sınıfları (`card`, `badge`, `dugme`, `secondary`, `form-grid`, `tablo-kaydir`, `kpi-satir`) ve tema değişkenlerini kullanır.
  - `tema-mavi.css`, `secondary` sınıfı olmayan her düğmeye hap şeklinde köşe verir. Resim ya da kart saran düğmeye `secondary` ekle.
- Hiçbir yerde **abonelik, ödeme, lisans, kredi ya da deneme ekranı** olmayacak.

**Güvenlik ve depo**
- Depo herkese açık. Şunları asla commit etme: anahtar, keystore, `key.properties`, `.env`, gerçek hasta ya da eczane verisi. Gizli bilgiler yalnızca ortam değişkeninde durur. Kullanıcıdan sohbete gizli bilgi yapıştırmasını isteme.
- Commit, PR ve yorumlara model adını yazma. Şu satırların hiçbirini ekleme:
  - `Claude-Session:`
  - oturum bağlantısı
  - "Generated with Claude Code"
  - `Co-Authored-By: Claude`

**Değiştirilmeyecekler ve sürümler**
- Şunları değiştirme: hesap kilitleme kuralı, 8 saatlik oturum süresi, güncelleme imzası, TC doğrulama.
- Gerçek SGK Medula, İTS, Netgsm, gerçek yazıcı ya da gerçek güncelleme geri almanın "çalıştığını" iddia etme; bunlar burada denenemiyor.
- Bu ortamdan GitHub sürümü (release) ya da etiketi (tag) oluşturulamıyor. Engeli aşmaya çalışma; sahibine söyle.
- TestFlight'a hiçbir şey gönderme.

**Veri**
- Geri alınması zor ya da veri silen bir işi yapma; sor.

**Türkçe metin**
- Türkçe metinde `.lower()`, `.upper()` ve `.casefold()` kullanma.
- Python'da `eczane_etiket/metin.py` içindeki `tr_upper` (yazdırma) ve `tr_fold` (arama) fonksiyonlarını kullan.
- JavaScript'te `toLocaleUpperCase('tr-TR')` ya da mevcut sadeleştirme fonksiyonlarını kullan.

---

## Çalışma ve gönderme düzeni

- Çalışma dalı: `claude/eczanem-programi-x46giz`. Dalda senin yapmadığın commit varsa önce ne olduklarını öğren; asla üzerine yazma.
- **Test komutları** (`npm test` iki dakikadan uzun sürer; arka planda çalıştır):
  - `cd web && npm run lint && npm test`
  - `ECZAM_CHROMIUM=/opt/pw-browsers/chromium node --test e2e/csp.test.cjs`
  - `ECZAM_CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test --trace off`
  - `cd mobil-uygulama && npm test`
  - Python: `xvfb-run -a <venv>/bin/python -m pytest -q`. Tkinter yalnızca sistemdeki Python 3.12 ile çalışır; önce `apt-get install -y python3-tk` yap, sonra `python3.12 -m venv --system-site-packages`.
  - `npm audit` (web ve mobil-uygulama klasörlerinde).
- **Yeni test eklerken:**
  - Yeni Playwright dosyasını `web/playwright.config.js` içindeki `testMatch` listesine ekle.
  - Yeni veritabanı tablosunu `web/server/yedek.js` içindeki `TABLO_SIRASI` listesine ekle. Eklemezsen `tests/kalite.test.js` kırılır.
  - Her test kullanıcısının dakikada 120 yazma isteği hakkı var. Çok istek atan testleri birkaç test kullanıcısına dağıt.
- **Gönderme sırası:**
  1. Bütün yerel testler geçsin.
  2. `git push`.
  3. `gh api repos/Bluetwinklez/eczane-etiket/pulls` ile **taslak PR** aç. Başlık ve açıklama Türkçe olsun; yerel test sayılarını yaz.
  4. Bütün GitHub kontrolleri yeşil ve `mergeable_state` "clean" olana kadar bekle. Arka planda döngüyle bekle; ön planda `sleep` kullanma.
  5. `gh api -X POST .../pulls/N/ccr/ready_for_review`
  6. `gh api -X PUT .../pulls/N/merge -f merge_method=squash -f sha=<head> -f commit_title="<başlık> (#N)" -f commit_message=""`
  7. `git fetch origin main && git checkout -B claude/eczanem-programi-x46giz FETCH_HEAD && git push --force-with-lease`
- **Kırmızı CI asla birleştirilmez;** kök nedeni düzelt.
- Yalnızca `gh api` (REST) çalışır; `gh pr` ve GraphQL çalışmaz.
- `kurulum/**`, `web/package*.json` ya da `web/server/surum.js` değişirse **"Eczam-Kurulum.exe (derle ve dene)"** kontrolünün de yeşil olması gerekir.
- Hiçbir testi atlama, kapatma ya da gevşetme.
- Her düzeltme için testi göster: düzeltme olmadan kırılsın, düzeltmeyle geçsin. Bunu yaparken dosyanın tamamını değil, yalnızca düzeltmeyi geri al.

---

## 1. Her turda önce: tam test ve hata taraması

Yeni özellikten önce bunları yap. Her bulguyu raporla; gerçek olanı testiyle düzelt.

1. **Bütün sayfalar, her rolle.** `ECZAM_TARAMA_KLASORU=<klasör> npx playwright test tam-tarama` komutu 3 rolde (yönetici, eczacı, kasiyer) yaklaşık 55 sayfayı açar.
   - Ekran görüntülerini `montage <dosyalar> -tile 3x2 -geometry 640x400+4+4 cikti.png` ile birleştir ve **gözle bak**. Aradıkların: kesik yazı, üst üste binen sütun, okunmayan renk, bozuk boş ekran.
   - Telefon genişliğinde (390 px) de bak.
2. **Bozuk girdi.** Geçici bir `web/tests/zz-*.test.js` dosyası yaz; işin bitince sil, commit etme.
   - `server/app.js` içindeki bütün POST, PUT ve DELETE uçlarına önce makul bir gövde gönder.
   - Sonra her alanı sırayla şu değerlerle değiştir: 999999999999999, 8699525095328, -1, 0, 1.5, '', null, 5000 karakterlik metin, {a:1}, [1,2], true, '2026-13-45', '__proto__'. Kimlik olarak 1 ve 999999 kullan.
   - Dış ağı kapat. Giriş, yedek geri yükleme, veri taşıma, Medula/İTS, push bildirimi ve yapay zeka uçlarını atla.
   - Her 5xx bir hatadır. Tek istisna: ağ kapalıyken `/api/titck/indir` ve `/api/sgk/indir` uçlarının vermesi beklenen 502.
   - Saçma veriyi kabul eden 2xx yanıtlarını da ara (çok büyük miktar, boş tarih, silinmiş kayda bağlı veri).
3. **Kapsam.** `node --test --experimental-test-coverage --test-coverage-include="server/**" "tests/**/*.test.js"` çalıştır. En az kapsanan dosyaları satır satır oku; test edilmemiş dalları yönetici ve kasiyer olarak elle dene.
4. **İş akışları uçtan uca:**
   - satış (indirim, puan, bölünmüş ödeme) → iade → kasa kapanışı
   - karekodlu mal kabul → stok ve partiler → sayım → düzeltme
   - fatura fotoğrafı ya da PDF → okuma (sahte okuyucuyla) → düzenleme → onay → stoğa alma → Excel
   - reçete numarası yapıştırma → doldurma → kontrol → toplu kontrol → elle sonuç → yedek ve geri yükleme
   - satış ve iade sonrası Stok Analizi sayıları

   Her akıştan sonra stok, parti, hareket satırları, kasa ve raporların birbirini tuttuğunu kontrol et.
5. **Etiket programı:**
   - pytest'i çalıştır.
   - Gerçek pencereyi aç; her diyaloğu ve her temayı dene.
   - Hızlı Yapıştır'a farklı yapıştırmalar ver: boş, çöp, 20.000 karakter, gerçek Medula satırları.
   - Her etiket boyutunu (50x30, 60x40, 80x50, A4) dolu ve boş bir girişle PDF'e bas, `pdftoppm -png` ile resme çevirip bak.
   - Ekran görüntülerini 1440x900 ve 1100x720 boyutlarında al ve bak.

---

## 2. Alış Faturaları — kalan adımlar

Bunlar yapıldı, yeniden yapma:
- küçük resim, görüntüleyici, süzgeçler, Excel ve CSV
- sürükle-bırak
- PDF yükleme (pdf.js) ve ilerleme çubuğu
- elle fatura girişi

**e. Onaydan önce kontrol listesi.** Okumadan sonra şu kontroller bir liste olarak gösterilsin; eczacı işaretlemeden onay verilmesin:
  - Satır toplamları fatura toplamını tutuyor mu (KDV hariç, KDV, genel toplam; küçük yuvarlama payı ile)?
  - KDV oranları mantıklı mı (%0, %1, %10, %20)?
  - Aynı tedarikçiden aynı fatura numarası daha önce girildi mi?
  - Kataloğa bağlanamayan barkod var mı? Varsa ada göre öneri sunulsun ve tek tıkla bağlanabilsin.
  - Fiyatı değişen ürünler (rozetler zaten var).
  - Onay isteği bu listeyi sunucuda da denetlesin. Testleri yaz.

**f. Ek özellikler:**
  - Tedarikçi bazında aylık toplamlar.
  - Stoğa alınmış faturada "Stoğa al" düğmesi açıkça pasif görünsün.
  - Detay ekranında klavye kısayolları.
  - Telefon uygulamasının "Fatura Tara" ekranında küçük resim, görüntüleyici ve PDF yükleme. Mobil varlık değişirse `web/public/mobil/sw.js` içindeki önbellek sürümünü artır.

Her adımı test et: API testleri, `app.locals.faturaOkuyucu` sahte okuyucusuyla Playwright, 1366 px ve 390 px ekran görüntüleri.

---

## 3. Reçete Kontrol — kalan adımlar

Bunlar yapıldı:
- kural motoru (`web/server/receteKontrol.js`)
- ekran (`#recete-kontrol`)
- elle sonuç, notlar, numara listesi, toplu kontrol, ana sayfa satırı
- 8 doğrulanmamış hazır kural

Rakip EczAILabs'ten metin, kod listesi, logo ya da veri kopyalama; kendi yolumuzla, herkese açık SUT ve SGK kaynaklarından yaz.

- **a.** Bekleyen reçete numarasını mevcut Medula köprüsünden doldurma; yalnızca kullanıcı bilgileri girilmişse çalışsın. Mevcut Medula test sahteleriyle test et; canlı çalıştığını iddia etme.
- **b.** Yüklü resmi SUT listelerini kontrole bağla:
  - EK-4/D yüklüyse (`sgk_ek4d_*` tabloları), her ilacın tanılarının hangi muafiyet gruplarına girdiğini göster.
  - EK-4/F kuralları ilaçla eşleşiyorsa, kural metnini liste adıyla birlikte "İncele" nedeni olarak göster. Eşleştirme `GET /api/sgk/ilac/:id` ile aynı olsun.
- **c.** Kendi yazdığımız iki başvuru sayfası; "doğrulanmadı" rozetiyle gelsin ve eczacı düzenleyebilsin:
  - Medula uyarı kodları ve her biri için sade Türkçe "neyi kontrol et" notu.
  - "Hangi branş hangi raporu yazar" listesi.
- **d.** Tanı ve etken maddeye göre çapraz satış:
  - Her önerinin bir gerekçesi olsun.
  - Etkileşim nedeniyle kaçınılacak ürünler gösterilsin (`etkilesimler` yeniden kullanılsın).
  - Reçetesiz müşteri için bir form olsun: yaş grubu, cinsiyet, kronik hastalık ve şikâyet düğmeleri.
  - Yalnızca eczanenin kataloğundaki ürünler önerilsin; uydurma ürün yok.
- **e.** Ekip:
  - Görevlere etiketler: SGK ret, Rapor bitiyor, Eksik ilaç, Doktor aranacak, Veresiye, Acil.
  - Reçete ekranında "Bu reçeteden görev oluştur" düğmesi.
- **f.** (Uygunsa, sonra) Yeni reçetelerin arka planda otomatik kontrolü. Yalnızca canlı Medula bağlantısıyla ve bir anahtarın arkasında çalışsın.

Raporda her zaman yaz: sonuçlar karar desteğidir, resmi SGK kararı değildir; kurallar eczacı gözden geçirene kadar doğrulanmamıştır.

---

## 4. Stok Analizi — sonraki fikirler

Bunlar yapıldı: `#stok-analizi` sayfası, `web/server/stokAnalizi.js`, Excel. İşe yararsa sırayla:

1. Analizdeki "bitecek" ürünlerden **tek tıkla sipariş taslağı** (Siparişler ekranına).
2. **Geçen yılın aynı dönemiyle** karşılaştırma (mevsimsel ürünler).
3. **Kategori ve tedarikçi bazında** görünüm.
4. Yeni "bitecek" ve "SKT riski" ürünler için **haftalık bildirim**, mevcut bildirim merkeziyle.
5. Ana sayfaya küçük bir "Stok durumu" satırı. Ana sayfanın iki görünümü var: varsayılan `gosterge.js` ve klasik `anasayfa.js`.

---

## 5. Etiket programı — her turda

- Tarama bittikten sonra eczacının tezgâhta işine yarayacak **1–2 gerçek özellik** ekle ve testlerini yaz.
  - Saf mantık `eczane_etiket/ui_extras.py` dosyasına ya da kendi modülüne girer.
  - Ekran davranışı gerçek Tk penceresiyle test edilir.
  - Davranış değişince `__version__` (ve `pyproject.toml`) değerini artır ve CHANGELOG'a yaz.
- **Henüz incelenmeyenler:**
  - `data.check_drug_safety_warnings` ve `get_drug_safety_classes`
  - `medula_watcher.py`: panoya çok büyük ya da çöp metin gelince ne oluyor?
  - `diagnostics.py`
  - `translator.py` çıktı kalitesi
  - Şekli denetlenmeden okunan JSON dosyaları: profiller, şablonlar, personel, ilaç listesi düzenlemeleri
  - İlaç Rehberi penceresi: küçük ekranda ve her temada
- **Windows uyarıları:**
  - CI testleri Windows'ta da çalışır; orada yazı tipleri daha dar ve ekran küçüktür. Tk testleri pencere boyutuna bağlı olmasın; ölçüyü `winfo_reqwidth()` ile al ya da ölçülen genişliği taklit et.
  - Modal diyalog açan Tk testi CI'yi kilitler; diyaloğu taklit et.
- **Dürüstlük:**
  - Etiket programı ilaç fiyatı tutmaz; uydurma tutar gösterme.
  - Doz sınırları, etkileşim listesi ve İlaç Rehberi'nin SUT içeriği genel bilgidir; ekrandaki uyarıları koru.
- `baslat.bat` burada çalıştırılamaz; yalnızca yapısı test edilir. Raporda bunu söyle.

---

## 6. Avlanacak hata kalıpları

- Aynı satırın iki kez girilerek satır başı sınırın aşılması.
- Stoğun hareket satırı ya da parti güncellemesi olmadan değişmesi.
- Doğrulanmamış serbest metin ya da kimlik: 500 hatası ya da "[object Object]".
- `Object.hasOwn` kullanılmadan yapılan nesne anahtarı araması.
- Eksi LIMIT değerinin "sınırsız" anlamına gelmesi.
- Üst sınırı olmayan para ya da miktar.
- Boş değerin sessizce 0 sayılması ya da doğru değerin üzerine yazılması.
- Düzenleme formunda olmayan alanın kayıtlı değeri silmesi.
- Geçmişin hâlâ gösterdiği kaydın silinmesi.
- Yalnızca biçimi denetlenen tarih.
- Satış genelindeki indirimi, puanı ya da iadeyi saymayan tutar.
- Ekranda gerçekmiş gibi duran uydurma sayılar.
- "+N daha" notu olmadan kesilen liste.
- PDF metninde emoji.
- Türkçe metinde `.lower()` ya da `.upper()`.
- İki kez gönderilen sorgu parametresi (`?x=1&x=2` dizi olarak gelir) sessizce varsayılana dönüşmesi.
- `hidden` özelliğinin yanında satır içi `display:` stili (öğe hiç gizlenmez).
- Yedeğe eklenmemiş yeni tablo.
- Yükleme anına denk gelince kırılan test: gerçek nedeni bul.

---

## 7. Rapor biçimi

İş bitince kısa ve sade Türkçeyle raporla; sıra şöyle olsun:

1. Tam taramada neler denendi ve ne bulundu: sayfa, rol, istek ve bulgu sayıları.
2. Fatura, Reçete Kontrol ve Stok Analizi'nde hangi adıma gelindi.
3. Web tarafı ve etiket programı için ayrı satırlar.
4. **"Senden beklenen" her zaman en sonda.** Oradaki işleri kendin yapma.

---

## Sahibinin şu an yapması gerekenler (bilgi için)

1. GitHub → Releases → **v1.14.3** sürümünü yayınla.
2. Sistem Durumu → Yapay Zeka Bağlantısı bölümüne **Claude API anahtarını** gir.
3. Reçete Kontrol'deki **8 hazır kuralı** SUT metniyle karşılaştır.
4. `Eczam-Kurulum.exe` dosyasını kendi bilgisayarında dene.
5. İstersen Medula ve İTS bilgilerini `.env` dosyasına gir (sohbete yazma).
