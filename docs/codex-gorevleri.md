# Eczam — Sonraki Geliştirmeler (Codex görev raporu)

Tarih: 5 Aralık 2026 · Hazırlayan: proje bakımcısı · Hedef: bu dosyadaki görevleri **sırayla, her görev ayrı PR** olacak şekilde uygulamak.

Bu rapor, projenin mevcut durumunu inceleyip (web paneli, iOS uygulaması, sunucu, testler) **eksik olanları ve en çok değer katacak eklemeleri** öncelik sırasıyla listeler. Her görevde: neden gerekli, ne yapılacak, hangi dosyalar, kabul kriterleri ve test beklentisi vardır.

---

## 0. Codex için çalışma kuralları (önce bunu oku)

**Kesin kurallar**
- Commit mesajlarına, PR başlık/açıklamalarına ve kod yorumlarına **yapay zeka model adı yazma**.
- **API anahtarı, keystore, `key.properties`, sertifika, `.p8/.p12` dosyalarını asla commit etme.** Gizli değerler yalnızca GitHub Secrets / sunucu ortam değişkeni olur. Kullanıcıdan sohbete gizli değer yapıştırmasını isteme.
- Her görev = ayrı dal + ayrı PR. PR açıklaması Türkçe, kısa "Özet" ve "Test" bölümleriyle.
- PR açmadan önce **`cd web && npm run lint && npm test`** temiz geçmeli (şu an 337 test). Mobil kabuk için `cd mobil-uygulama && npm test`.
- Mevcut davranışı bozma; tüm yeni özellikler mevcut rollere (admin / eczaci / kasiyer) uygun yetki kontrolüyle gelmeli. Kasiyer **maliyet/kâr** göremez.

**Proje yapısı**
| Yer | İçerik |
|---|---|
| `web/server/` | Node 22/24, Express 5, `node:sqlite` (tek dosya SQLite). Giriş noktası `server/index.js`, uygulama `server/app.js` |
| `web/server/routes/*.js` | API uçları; `app.js` içinde `app.use('/api/...', requireLogin, requireRole(...), router)` ile bağlanır |
| `web/server/db.js` | Şema. Yeni sütun: `sutunEkleGerekirse(tablo, sutun, tanim)`; yeni tablo: `CREATE TABLE IF NOT EXISTS` |
| `web/server/yedek.js` | `TABLO_SIRASI` — **her yeni tablo buraya eklenmeli** (yedek/geri yükleme) |
| `web/public/js/views/*.js` | Web panel ekranları (`Views.xxx = { render(container, ctx) }`), `index.html`'e script, `app.js`'de `NAV`, `TITLES`, `VIEW_MAP`, `ikonlar.js`, `commandPalette.js` kayıtları |
| `web/public/mobil/` | Telefon arayüzü (Capacitor kabuğu bunu yükler). Ekranlar `mobil-islemler.js` → `window.EczamEklenti` dönüşüne eklenir; hızlı işlemler `mobil.js` → `HIZLI_ISLEMLER`. Her değişiklikte `sw.js` içindeki `SURUM` artırılır. Yeni metinler `mobil-dil.js` sözlüğüne (aynı anahtar iki kez olursa test kırılır) |
| `mobil-uygulama/` | Capacitor 9 iOS kabuğu (iOS 16+, Node 24) |
| `web/tests/*.test.js` | `node --test`; `tests/helpers.js` → `sunucuBaslat()`, `girisliIstemci(base, 'admin'|'eczaci'|'kasiyer')` (bellek içi DB, demo veri) |
| `eczane_etiket/` | Eski Tkinter masaüstü uygulaması (Python testleri CI'da) |

**Kod stili**
- Kod yorumları Türkçe ve ASCII (ç/ş yerine c/s); kullanıcıya görünen metinler düzgün Türkçe.
- Tarih/saat için `server/zaman.js` (`yerelGun`, `sqlYerelGun`) kullan; UTC/yerel karışmasın.
- Para: 2 haneye yuvarla; yüzdeler 1 hane.
- Kök `.gitignore` `*.csv`, `*.xlsx`, `*.zip`, `*.pdf` dosyalarını yok sayar; test örnek dosyası eklerken `git add -f` gerekir.
- Yapay zeka çağrıları için mevcut kalıp: `server/faturaOku.js` / `server/urunRehberi.js` (Anthropic + OpenAI, JSON şeması, test için `app.locals.xxx` ile sahte üretici).

---

## 1. Öncelik özeti

| # | Görev | Öncelik | Tahmini büyüklük | Neden |
|---|---|---|---|---|
| 1 | Büyük katalog performansı (sayfalama, sunucu tarafı arama) | **P0** | Orta-Büyük | Başka bir programdan 20–50 bin ürün aktarılınca 10 ekran tüm listeyi çekiyor |
| 2 | Yedeği gerçekten geri yükleyerek doğrulama | **P0** | Küçük | Yedek "var" ama "açılıyor mu" bilinmiyor |
| 3 | Güvenlik sertleştirme (CSP, genel hız sınırı, oturum/cihaz yönetimi, yöneticiye 2FA zorunluluğu) | **P0** | Orta | Sağlık verisi işleniyor |
| 4 | KVKK araçları (açık rıza, veri dışa aktarma, anonimleştirme, saklama süresi) | **P0** | Orta | Özel nitelikli kişisel veri |
| 5 | Gerçek telefon bildirimleri (push) | P1 | Orta | Gün sonu, kritik stok, okunan fatura için |
| 6 | Android sürümü | P1 | Orta | Eczacıların yarısı Android kullanıyor |
| 7 | e-Fatura klasör izleme (otomatik içe alma) | P1 | Küçük | Entegratörden inen XML'ler elle yükleniyor |
| 8 | Muhasebe dışa aktarım paketi (Logo/Luca/Mikro uyumlu) | P1 | Orta | Muhasebeciye aylık veri |
| 9 | Depo (B2B) sipariş/fiyat adaptör altyapısı | P1 | Orta | Sipariş şu an e-posta/CSV |
| 10 | Şubeler arası stok dengeleme önerisi | P1 | Küçük | Bir şubede biten ürün diğerinde fazla |
| 11 | SKT önerisinden tek tıkla kampanya + raf etiketi | P1 | Küçük | Öneri var, uygulaması elle |
| 12 | Veri taşıma: eşleştirme profilleri (eski program şablonları) | P1 | Küçük | Her aktarımda sütunları tekrar seçmek |
| 13 | Uçtan uca (Playwright) testleri CI'a | P2 | Orta | Arayüz kırılmalarını yakalamak |
| 14 | Web panelini çok dilli yapma (EN) | P2 | Orta | Mobil zaten çok dilli |
| 15 | Hasta self-servis bağlantısı (ilaç isteği / "geldi mi?") | P2 | Orta | İstek defteri hastadan doğrudan dolsun |
| 16 | Soğuk zincir sensör girişi (IoT) | P2 | Küçük | Sıcaklık şu an elle giriliyor |
| 17 | Aylık yönetici raporu (PDF, e-posta) | P2 | Küçük | Ay sonu özet |
| 18 | Telefonda çevrimdışı katalog | P2 | Orta | İnternet kesilince arama çalışsın |
| 19 | Erişilebilirlik ve klavye denetimi | P2 | Küçük | Kasa hızı ve yasal uyum |
| 20 | ÖKC (yazarkasa) entegrasyonu — araştırma + adaptör iskeleti | P3 | Büyük | Donanım/sertifikasyon bağımlı |

---

## 2. Görevler (ayrıntılı)

### Görev 1 — Büyük katalog performansı (P0)

**Sorun.** `GET /api/ilaclar` sınırsız tüm ürünleri (stok ve hesaplamalarla) döndürüyor. Şu web ekranları bunu açılışta tek seferde yüklüyor: `emanetler, etiketler (2 kez), etkilesimler, istekler, kalite, kampanyalar, malKabul, sayim, stok, transferler` (`grep "Api.get('/api/ilaclar')" web/public/js/views`). `malKabul` ayrıca tüm ürünleri bir `<select>` içine basıyor ve e-Fatura önizlemesinde her satır için bu `<select>`'i tekrar üretiyor. Veri taşıma ile 20–50 bin ürün gelince bu ekranlar saniyeler sürer, tarayıcı kilitlenebilir.

**Yapılacaklar**
1. Sunucu: `GET /api/ilaclar` için `?q=&limit=&offset=&sirala=&filtre=` desteği; `q` yoksa ve `limit` verilmemişse **geriye uyumluluk** için mevcut davranış korunabilir ama ekranlar yeni parametrelerle çağrılmalı. Yanıtta toplam sayı için `X-Toplam` başlığı ya da `{ satirlar, toplam }` (yeni uç: `GET /api/ilaclar/ara`).
2. Arama: ad, barkod, etken madde; Türkçe büyük/küçük harf duyarsız (bkz. `musteriler.js` içindeki JS tarafı karşılaştırma ya da normalleştirilmiş arama sütunu `arama_metni` + indeks).
3. İndeksler: `ilaclar(barkod)` zaten UNIQUE; `ilac_stok(sube_id, ilac_id)`, `satis_kalemleri(ilac_id)`, `satislar(sube_id, tarih)`, `ilac_partileri(ilac_id, sube_id, skt)` var mı kontrol et, yoksa ekle.
4. Ortak bir **ürün seçici bileşeni** yaz (`public/js/urunSecici.js`): yazdıkça sunucudan arayan, ok tuşları + Enter ile seçen açılır liste (bkz. `hizliSatis.js` içindeki arama). Yukarıdaki 10 ekrandaki `<select>`/tam liste kullanımlarını bununla değiştir.
5. `ilaclar.js` (İlaçlar listesi) sayfalı tablo: 100'er satır, "daha fazla" / sayfa numarası, sunucu tarafı sıralama.
6. Mobil `urunlerEkrani` zaten `limit` ile çiziyor; sunucu tarafı aramaya geçir.

**Kabul kriterleri**
- 50.000 ürünlük test veritabanında: İlaçlar, Mal Kabul, Stok, Sayım ekranları < 1 sn içinde açılıyor; `GET /api/ilaclar/ara?q=par` < 150 ms.
- Hiçbir ekran açılışta 1000'den fazla ürün çekmiyor.

**Testler**: 50k ürün üreten bir test (bellek DB), arama doğruluğu (Türkçe İ/ı, barkod), sayfalama sınırları, yetki (kasiyer maliyet alanı görmez).

---

### Görev 2 — Yedeği gerçekten geri yükleyerek doğrulama (P0)

**Sorun.** `server/kurulum.js → yedekSaglik()` son yedeği JSON olarak açıp tabloları sayıyor; ama **geri yüklenebilir** olduğunu kanıtlamıyor (şema uyumu, yabancı anahtarlar, bozuk satırlar).

**Yapılacaklar**
- `server/yedek.js`: `yedegiDogrula(dosya)` → geçici bir SQLite dosyasına (`os.tmpdir()`) mevcut şemayı kurup yedeği **içe aktarma kodunun aynısıyla** yükler, `PRAGMA foreign_key_check` ve `PRAGMA integrity_check` çalıştırır, tablo bazında satır sayılarını karşılaştırır, geçici dosyayı siler.
- Otomatik yedek alındıktan sonra haftada bir (ya da her yedekte, süre < 5 sn ise) doğrulama çalışsın; sonuç `ayarYaz('son_yedek_dogrulama', …)`.
- Sistem → Yedek sağlığı kartına "Son geri yükleme testi: ✅ 3 gün önce, 12.345 kayıt" satırı ve "Şimdi test et" düğmesi.
- Ana sayfadaki kritik uyarı: doğrulama başarısızsa göster.

**Kabul**: Bozuk yedek (eksik tablo, bozuk JSON, yabancı anahtar ihlali) testte "başarısız" çıkar; sağlam yedek "başarılı". Canlı veritabanına **hiçbir koşulda** dokunulmaz.

---

### Görev 3 — Güvenlik sertleştirme (P0)

**Mevcut durum.** CSP yalnızca `frame-ancestors 'self'` (`server/app.js`). Giriş için deneme sınırlayıcı var (`girisSinirlayici.js`), genel API sınırı yok. 2FA eklendi ama isteğe bağlı.

**Yapılacaklar**
1. **CSP**: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'`. Önce satır içi `<script>` ve `onclick=` kullanımlarını tara (`grep -rn "onclick=\|<script>" web/public`), harici dosyaya taşı. `login.html` ve `musteri-ekrani.html` dahil. Yazdırma için `window.open` + `document.write` kullanan yerler (urunRehberi.js hasta notu) CSP ile çalışmaya devam etmeli — gerekirse yazdırma sayfasını statik dosya yap.
2. **Genel hız sınırı**: kullanıcı/IP başına dakikada N istek (yazma uçları için daha düşük), `429` + `Retry-After`. Yapay zeka uçlarına (`/api/asistan`, `/api/faturalar` POST, `/api/urun-rehberi/*/olustur`) ayrı ve daha sıkı sınır (maliyet koruması).
3. **Oturumlar ekranı**: kullanıcı menüsünde "Açık oturumlarım" (cihaz/tarayıcı, IP, son etkinlik), tek tek ya da hepsini kapatma. Yönetici başka kullanıcının oturumlarını kapatabilir. (`oturumlar` tablosu `server/oturumDeposu.js`'de.)
4. **2FA zorunluluğu**: Sistem ayarı "Yöneticiler için iki adımlı giriş zorunlu"; açıksa 2FA'sı olmayan yönetici girişte kurulum ekranına yönlendirilir.
5. **Güvenlik başlıkları**: `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, HTTPS'te `Strict-Transport-Security`.
6. `SECURITY_AUDIT.md` güncelle.

**Kabul**: Tüm ekranlar CSP ile konsol hatası vermeden çalışıyor (Playwright ile her NAV sayfasını gezip `securitypolicyviolation` olayı dinleyen test). Hız sınırı testleri.

---

### Görev 4 — KVKK araçları (P0)

**Neden.** Müşteri kartında sağlık notu, gebelik durumu, alerji, ilaç geçmişi tutuluyor (özel nitelikli kişisel veri). `server/sablonlar/gizlilik.html` politikası var ama uygulama içinde araç yok.

**Yapılacaklar**
- `musteriler`: `acik_riza_tarihi`, `acik_riza_kapsami` (sağlık verisi, ileti/kampanya), `riza_kaynagi` (kasada sözlü/yazılı/dijital) sütunları. Müşteri formunda onay kutuları; sağlık notu alanı rıza yoksa kilitli/uyarılı.
- **Aydınlatma metni** yazdırma (eczane adıyla doldurulmuş A4) ve WhatsApp/SMS ile gönderme bağlantısı.
- **Veri talebi araçları** (yönetici): müşterinin tüm verisini JSON/PDF olarak dışa aktarma; "sil" talebinde yasal saklama gereken satış/reçete kayıtları korunup kişisel alanların **anonimleştirilmesi** (ad → "Silinmiş müşteri #id", telefon/TC/adres/notlar boş).
- **Saklama süresi**: Sistem ayarı (ör. son işlemden 10 yıl); süresi dolanları listeleyen ve toplu anonimleştiren ekran.
- İşlem kaydına (islemKaydi) bu işlemleri yaz.

**Kabul/Testler**: anonimleştirme sonrası satış raporları ve ciro değişmez; dışa aktarma yalnızca admin; rıza olmadan sağlık notu kaydı uyarı verir.

---

### Görev 5 — Gerçek telefon bildirimleri (P1)

**Neden.** Gün sonu özeti, kritik stok, okunan fatura, ilaç hatırlatma zamanı için şu an telefona bildirim gelmiyor (yalnızca uygulama açılınca görülüyor).

**Yapılacaklar**
- `mobil-uygulama`: `@capacitor/push-notifications` (Capacitor 9 uyumlu sürüm), izin isteme akışı, cihaz belirtecini `POST /api/bildirim-cihazlari` ile kaydetme (kullanıcı + platform + belirteç).
- Sunucu: APNs (token tabanlı, `.p8` anahtar **ortam değişkeninden/Secrets'tan**, dosya repoya girmez) ile gönderici `server/push.js`; HTTP/2 ile `api.push.apple.com`. Anahtar yoksa sessizce devre dışı.
- Olaylar: gün sonu özeti (ayarlanan saatte; `gunSonuOzeti.js` zamanlayıcısına bağla), kritik stok (günde en fazla 1), fatura okundu/okunamadı, toplu ürün bilgisi bitti.
- Kullanıcı başına bildirim tercihleri ekranı (telefonda Profil).
- `testflight.yml`: Push yetkisi (entitlement) ve gerekirse provisioning güncellemesi.

**Kabul**: APNs anahtarı yokken hiçbir şey kırılmaz; testte gönderici sahte istemciyle (enjekte) çağrılır; belirteç silinince (410) kayıt temizlenir.

---

### Görev 6 — Android sürümü (P1)

- `npx cap add android` (Capacitor 9), `mobil-uygulama/scripts/hazirla.js` iOS ile aynı web varlıklarını kopyalasın.
- Kamera (barkod), dosya seçme (fatura/ürün fotoğrafı), paylaşım, WhatsApp bağlantıları Android'de test edilmeli.
- CI: `android-build.yml` → imzasız debug APK artifact. Play Console iç test yüklemesi ayrı iş akışı; **keystore ve `key.properties` yalnızca GitHub Secrets'tan**, repoda olmaz (`.gitignore` kontrol et).
- `docs/STORE_LISTING.md`'ye Play bölümü.

---

### Görev 7 — e-Fatura klasör izleme (P1)

- Sistem ayarı: "Gelen e-Fatura klasörü" (ör. entegratörün indirme klasörü / OneDrive). Sunucu bu klasörü dakikada bir tarar; yeni `.xml`/`.zip` dosyalarını `POST /api/faturalar/xml` mantığıyla içe alır (`server/routes/faturalar.js`), işlenen dosyayı `islenen/` alt klasörüne taşır, hatalıyı `hatali/`.
- Aynı ETTN ikinci kez alınmaz (faturalar tablosunda ETTN tekilliği kontrolü).
- Alış Faturaları ekranında "Klasörden gelen" rozeti ve son tarama durumu.
- Testler: geçici klasöre örnek XML koyup taramayı tetikleyen test (`tests/ornekler/e-fatura-ornek.xml` mevcut).

---

### Görev 8 — Muhasebe dışa aktarım paketi (P1)

- Muhasebe ekranına "Aylık muhasebe paketi" düğmesi: seçilen ay için ZIP içinde
  - `satislar.xlsx` (gün/ödeme tipi/KDV oranı kırılımı),
  - `alis-faturalari.xlsx` (tedarikçi, VKN, fatura no, ETTN, matrah, KDV — `faturalar` + `mal_kabulleri`),
  - `kasa.xlsx`, `giderler.xlsx`, `e-arsiv-faturalari.xlsx`,
  - `ozet.pdf`.
- Logo/Luca/Mikro'nun "Excel'den fiş aktar" şablonlarına uygun sütun düzeni seçeneği (araştırıp sütun başlıklarını ayarlanabilir şablon olarak tut; kesin biçimi bilmiyorsan genel şablon + kullanıcı eşlemesi).
- XLSX yazıcı: `server/xlsxYaz.js` (bağımlılıksız) mevcut; ZIP için `zlib` + `xlsxYaz` içindeki zip kodunu ortak modüle ayır.

---

### Görev 9 — Depo (B2B) sipariş/fiyat adaptör altyapısı (P1)

- `server/depolar/` altında adaptör arayüzü: `siparisGonder(siparis)`, `fiyatStokSorgula(barkodlar)`, `durumSorgula(siparisNo)`.
- Hazır adaptörler: `eposta` (mevcut e-posta gönderimi), `csv` (indirilebilir dosya), `sahte` (test). Gerçek depo API'leri için yalnızca iskelet + belge (kimlik bilgileri tedarikçi kaydında **şifreli** saklanır, `bulutYedek.js` içindeki AES-GCM yardımcılarını kullan; yedeklere girmesin).
- Otomatik sipariş listesine (Siparişler → 🤖) "depodan canlı fiyat/stok sor" düğmesi (adaptör destekliyorsa).

---

### Görev 10 — Şubeler arası stok dengeleme önerisi (P1)

- `GET /api/transferler/oneri`: bir şubede stok ≤ 3 gün yetecek, diğerinde ≥ 45 gün yetecek ürünler (`server/stokAnaliz.js → stokYeterlilik`); önerilen adet; SKT'si yakın partiler önce.
- Şube Transferleri ekranına "Önerilen transferler" kartı; seçilenlerden tek tıkla transfer taslağı.
- Yalnızca çok şubeli kurulumda görünür.

---

### Görev 11 — SKT önerisinden tek tıkla kampanya + raf etiketi (P1)

- Telefondaki "Öneriler" ve web Kampanyalar ekranında, `sktIndirim` önerisi (`server/oneriler.js`) için "Kampanya oluştur" düğmesi: ürün hedefli, önerilen yüzde, bitiş = SKT − 7 gün.
- Oluşturulan kampanya için raf etiketi (indirimli fiyat, "SKT yakın" ibaresi) yazdırma (`etiketler` ekranı altyapısı).
- Kampanya bitince/ürün tükenince otomatik pasifleşme.

---

### Görev 12 — Veri taşıma eşleştirme profilleri (P1)

- `server/veriTasima.js`: kullanıcının yaptığı sütun eşleşmesini "profil" olarak kaydet (başlık imzası → eşleşme). Aynı başlıklara sahip dosya gelince profil otomatik uygulanır.
- Eski eczane programları için **örnek** profiller: gerçek dışa aktarma dosyalarının başlıkları bilinmeden uydurma; kullanıcıdan gelen ilk gerçek dosyayla oluşturulacak şekilde "profili kaydet" düğmesi yeterli.
- Büyük dosyalar (100 bin satır) için içe aktarmayı 2.000'lik partilerle yap, ilerleme çubuğu göster (şu an tek istek).

---

### Görev 13 — Uçtan uca testler CI'a (P2)

- `web/e2e/` altında Playwright testleri (CI'da `--trace off`): giriş + 2FA, hızlı satış penceresi (F9), kasa satışı, fatura → stoğa al, veri taşıma (örnek xls), ürün bilgisi sekmesi, telefon arayüzü (iPhone 13 emülasyonu) Hızlı Satış ve Fatura Tara.
- Her NAV sayfasını gezip konsol hatası olmadığını doğrulayan "duman testi".
- `web-test.yml`'e ayrı iş; Playwright tarayıcı kurulumu önbellekli.

---

### Görev 14 — Web panelini çok dilli yapma (P2)

- Mobildeki `mobil-dil.js` yaklaşımını (metin düğümü çevirisi + sözlük + yinelenen anahtar testi) web'e uyarlamak ya da `t('...')` yardımcısı. Önce menü, kasa, hızlı satış, ürün kartı, raporlar.
- Dil seçimi kullanıcı menüsünde; tarih/para biçimi `Intl` ile.

---

### Görev 15 — Hasta self-servis bağlantısı (P2)

- Eczaneye özel, herkese açık ama **tahmin edilemez belirteçli** bir sayfa: hasta ad + telefon + istediği ürün yazar → `istekler` tablosuna "hastadan" kaynağıyla düşer; eczacı onaylayınca hastaya WhatsApp bağlantısıyla "ürününüz geldi" (mevcut `EczamWA.SABLONLAR.urunGeldi`).
- Hız sınırı, captcha benzeri basit koruma (zaman damgası + bal küpü alanı), KVKK aydınlatma onayı.
- Hasta kendi isteğinin durumunu takip numarasıyla görebilir.

---

### Görev 16 — Soğuk zincir sensör girişi (P2)

- `POST /api/kalite/sensor` (cihaz belirteciyle, kullanıcı oturumu gerekmez): `{ cihaz, sicaklik, nem, zaman }`. Belirteç Kalite ekranında üretilir/iptal edilir.
- Eşik dışı ölçüm → bildirim merkezi + (Görev 5 varsa) push.
- Kalite ekranında grafik (günlük min/max), dışa aktarım.

---

### Görev 17 — Aylık yönetici raporu (P2)

- Her ayın 1'inde: önceki ay ciro, kâr, en çok satanlar, zararına satılanlar (`/api/raporlar/urun-kar`), depo karşılaştırmasındaki olası tasarruf (`/api/faturalar/depo-karsilastirma`), SKT kaybı, personel performansı (öneri satışı dahil) → PDF (`pdfkit` mevcut) + e-posta (`gunSonuOzeti.js` gönderici altyapısı).

---

### Görev 18 — Telefonda çevrimdışı katalog (P2)

- Telefon, ürün kataloğunun hafif bir kopyasını (id, ad, barkod, fiyat, stok, raf) IndexedDB'de tutsun; `GET /api/ilaclar/degisenler?sonra=<zaman>` ile artımlı güncelleme (sunucuda `ilaclar.guncelleme` sütunu).
- İnternet yokken arama ve barkod okutma bu kopyadan çalışır; satış kuyruğa alınır (mevcut kuyruk altyapısı: `mobil.js → kuyruklaGonder`).

---

### Görev 19 — Erişilebilirlik ve klavye denetimi (P2)

- `@axe-core/playwright` ile ana ekranları tara; kontrast, etiket, odak sırası hatalarını düzelt.
- Kasa ve hızlı satışta tüm işlemler klavyeyle yapılabilmeli; kısayol listesi (`SistemAraclari.kisayollariGoster`) güncellensin.

---

### Görev 20 — ÖKC (yazarkasa) entegrasyonu: araştırma + iskelet (P3)

- Türkiye'de yeni nesil ÖKC (GMP3) entegrasyonu için kullanılan yöntemleri araştır; donanım/sertifika gerektirdiği için önce `docs/OKC_ARASTIRMA.md` ile yöntem, maliyet, gereken izinleri yaz.
- Kod tarafında `server/okc/` adaptör arayüzü (satışı yazarkasaya gönder, fiş no al) + sahte adaptör; gerçek uygulama bu araştırmadan sonra.

---

## 3. Bilinen sınırlar / doğrulanmamış noktalar (geliştirirken dikkat)

- **Veri taşıma** başka bir eczane programının gerçek dışa aktarma dosyasıyla denenmedi; yalnızca LibreOffice ile üretilmiş `.xls`, DOS-857 `.dbf`, Windows-1254 `.csv` ve SQL dökümüyle test edildi. SQL Server `.bak`/`.mdf` doğrudan okunur (`server/sqlYedek*.js`) (düz yedek SQL Server 2025 örnekleriyle, `tool/bak-ornek`; sıkıştırılmış yedek 2012, 2014, 2017 ve 2025 örnekleriyle doğrulandı, `ECZAM_BAK_ORNEK_MS`); şifreli yedek, ZSTD ile sıkıştırılmış yedek ve 2008 öncesi doğrudan okunamaz. Access `.mdb` yalnız Windows sürücüsüyle, Firebird `.fdb` hiç doğrudan okunamaz.
- **Sesli asistan**: iOS uygulama içi tarayıcıda (WKWebView) konuşma tanıma API'si büyük olasılıkla yok; şu an klavye dikte tuşuna yönlendiriyor. Gerçek çözüm için Capacitor konuşma tanıma eklentisi (Capacitor 9 uyumluluğu kontrol edilmeli) — Görev 5/6 ile birlikte ele alınabilir.
- **Ürün bilgileri (kullanım rehberi)**: Parol, Voltaren Emulgel, Talcid için örnek içerik elle yazıldı; yapay zekayla üretilenler dahil hepsi eczacı onayından geçmeli. "Eczacı onayladı" bayrağı ve onaysızları listeleyen ekran eklenebilir (küçük iş).
- **Fatura okuma** gerçek yapay zeka anahtarıyla uçtan uca denenmedi (testler sahte okuyucu ile).
- **Gün sonu** telefona kendiliğinden gelmiyor (Görev 5 çözer).
- Kasiyer ve eczacı demo hesaplarının varsayılan şifreleri kurulumda değiştirilmeli (kurulum kontrol listesi gösteriyor).

---

## 4. Teslim biçimi (her görev için)

1. Dal: `codex/<kisa-gorev-adi>`; tek konu.
2. Sunucu + arayüz + testler aynı PR'da; yeni tablo/sütun → `yedek.js TABLO_SIRASI`.
3. `npm run lint` ve `npm test` temiz; arayüz değiştiyse Playwright ile ekran görüntüsü alıp kontrol et.
4. PR açıklaması: **Özet** (kullanıcıya ne değişti, sade Türkçe), **Test** (ne çalıştırıldı, kaç test), **Bilinen sınırlar**.
5. Model adı, anahtar, sertifika, keystore yok.
