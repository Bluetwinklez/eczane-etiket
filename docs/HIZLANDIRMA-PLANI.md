# Eczam hızlandırma planı

Kaynak ağaç **68551a9**, uygulama **1.14.46**. Hedef tezgâh bilgisayarı **4 GB RAM, HDD veya yavaş SSD, 1366×768 ve eski ekran kartı**. Ölçüm makinesinin sınırları Bölüm 1'de, fiziksel cihaz kabulü Bölüm 5'tedir.

## 1. Ölçüm yöntemi ve ortam

Windows Server 2022 Datacenter Evaluation x64 (20348, 21H2), QEMU Virtual CPU 2.5+, 5 mantıksal vCPU (raporlanan yaklaşık 2,394 GHz), **10.172,4 MiB RAM**, Dengeli güç profili. Kayıt defterindeki disk QEMU HARDDISK sanal SCSI. Fiziksel HDD/SSD tipi **ölçülmedi**; Get-PhysicalDisk/CIM erişimi reddedildi. Node v24.22.0, SQLite 3.53.4, Python 3.15.2, Playwright 1.65.2, Chromium 159.0.8154.6.

Fikstür başlangıcı **20.016 ürün, 8.002 müşteri, 60.000 satış, 180.000 satış kalemi, 4.000 alış faturası, 40.000 fatura kalemi, 32 tedarikçi, 15.933 ilaç partisi**. Ana dosya **37,3 MiB**.

- Geçici dizinde gerçek SQLite dosyaları kullanıldı. Sentetik satırlar uygulamanın `db` bağlantısı üzerinden tek işlemde yazıldı. Tek şube ölçüldü. Satışlar 730 güne ve faturalar 365 güne yayıldı. Ürünlerin bir bölümünde eski stok/parti uyumluluk yolu çalıştırıldı. Gerçek hasta, hesap, yazıcı ve kamu bağlantısı kullanılmadı.
- Ortanca çift örneklemde ortadaki iki değerin ortalaması; p95 sıralı örneklerde `ceil(0,95 × n)` sırasıdır. Tablolardaki çiftler **ortanca / p95**. Süre ms, boyut KiB/MiB. 20 geçerli tekrarın altında kalan süreler **ölçülmedi** olarak işaretlendi. Tekil tanı, kod envanteri ve dosya boyutları ayrıca belirtildi.
- HTTP loopback üzerinden ayrı Node istemcisinden, gövde tamamen okunarak ölçüldü. Aksi belirtilmedikçe bir ısınma isteği gönderildi. Gövde baytı sıkıştırması açılmış boyuttur. Eşzamanlı `GET /api/auth/me` yoklamalarında tekrar başına en uzun başarılı cevap seçildi. Bu değer HTTP kuyruğu ve olay döngüsü etkisini birlikte gösterir. Kesintisiz blok için ayrıca `monitorEventLoopDelay` gerekir. Test kancası yalnızca deneme kota sayaçlarını sıfırladı. 4xx, kota reddi ve zaman aşımı başarı p95'ine katılmadı.
- Chromium headless shell, 4× CDP CPU, ağ şekillendirmesi kapalı, masaüstü 1366×768 ve telefon 390×844. Masaüstü giriş form submit olayından KPI görünürlüğü ve iki animasyon karesine kadar. Geçiş hash değişiminden içerik değişimi, bekleyen fetch kalmaması ve iki kareye kadar. Bu sınırlar FCP veya LCP ölçümlerinden farklıdır. Tarayıcı bağlamı ilk kullanımda temiz; Windows disk önbelleği temizlenmedi.
- HTTP, Playwright, açılış ve bellek örneklemleri bir süre aynı VM'de çakıştı. Yük etkisi p95'e dahildir. Hız bekçisi sabit disk, sürüm, güç modu ve antivirüs ayarıyla tek sürücü kullanmalıdır. VM ve headless kanıtı fiziksel HDD/GPU veya telefon pil ölçümü yerine geçmez.
- `docs/GELISTIRME-PLANI.md` çalışma ağacında ve yerel `git log --all -- <dosya>` aramasında yoktu. Karşılaştırma için `docs/CALISMA_TALIMATI.md:61`, son 120 commit, `yavasIstek.js`, `agirIs.js`, `paralel-istek.test.js`, `rapor-hiz.test.js`, `oneri-hiz.test.js` kullanıldı. Ölü stok ve önerilerin toplu sorguları (`934dd5e`, `06a8328`), 60 sn bildirim önbelleği (`4862501`), ağır okuma işçileri (`a699c29`), sayfalama (`90f788a`, `6d6865e`), ilk yüklemede 82→28 betik (`1697e29`), hafif kip ve efekt azaltma (`45cddf6`, `c7e5ca4`), Tk önizleme ve pano optimizasyonu (`887a7dc`, `c405b07`) mevcut. Plan kalan darboğazları hedefler.

## 2. Ölçüm sonuçları

### 2.1 HTTP ve eşzamanlı kasa yoklaması

203 yol parametresiz API GET bulundu; 185 rota 20 başarılı tekrar üretti. İlk taramada probe 15 ms aralıklı, ek koşuda eşzamanlı ve 35 ms sonra. İşçiyle tamamlanan uzun HTTP sürelerini kasa yoklamasıyla birlikte okuyun.

| GET | n başarı | HTTP ms | Gövde KiB | Yoklama ms | Durum |
| --- | --- | --- | --- | --- | --- |
| `/api/faturalar/excel` | 20 | 12.794,8 / 20.596,3 | 2.065,2 / 2.065,2 | 20,7 / 210,2 | 200 |
| `/api/faturalar/csv` | 20 | 12.616,3 / 19.309,5 | 3.653,6 / 3.653,6 | 5,9 / 36,3 | 200 |
| `/api/raporlar/urun-tipi` | 20 | 4.042,9 / 6.886,6 | 0,5 / 0,5 | 4.043,8 / 6.886,9 | 200 |
| `/api/raporlar/kar-zarar` | 20 | 1.596,3 / 4.965,1 | 83 / 83 | 1.397,5 / 4.936,3 | 200 |
| `/api/stok-analizi` | 20 | 2.682,2 / 3.941,1 | 9.916,7 / 9.916,7 | 7,4 / 43,8 | 200 |
| `/api/raporlar/olu-stok` | 20 | 987,4 / 3.803,3 | 955,8 / 955,8 | 742,2 / 1.278,9 | 200 |
| `/api/raporlar/abc` | 20 | 1.133,3 / 3.579,2 | 1.658,7 / 1.658,7 | 918,3 / 1.924,4 | 200 |
| `/api/gun-sonu/onizleme` | 20 | 1.539,1 / 3.306,4 | 3,1 / 3,1 | 1.314,7 / 3.279 | 200 |
| `/api/ilaclar/disa-aktar` | 20 | 1.237,4 / 3.167,8 | 1.411,5 / 1.411,5 | 869,7 / 1.566,2 | 200 |
| `/api/musteriler/disa-aktar` | 20 | 1.378 / 3.124,8 | 501,4 / 501,4 | 941,6 / 2.066,2 | 200 |
| `/api/uts/csv` | 20 | 2.164 / 3.089 | 1,7 / 1,7 | 2.079,6 / 3.079,4 | 200 |
| `/api/faturalar/depo-karsilastirma/excel` | 20 | 2.146,7 / 2.944,3 | 2.050,5 / 2.050,5 | 2.095,4 / 2.936,6 | 200 |
| `/api/stok-analizi/siparis-onerisi` | 20 | 1.603,6 / 2.628,5 | 0,1 / 0,1 | 1.604,9 / 2.630,6 | 200 |
| `/api/ilaclar` | 20 | 771,6 / 2.566,1 | 9.727,1 / 9.727,1 | 464,1 / 715,2 | 200 |
| `/api/sistem/kurulum` | 20 | 1.881,3 / 2.346,7 | 1,5 / 1,5 | 1.726 / 2.227,7 | 200 |
| `/api/raporlar/en-cok-satan` | 20 | 1.053,8 / 2.345,2 | 1,4 / 1,4 | 894,9 / 2.154,8 | 200 |
| `/api/raporlar/urun-kar` | 20 | 1.282,7 / 2.046,5 | 136,7 / 136,7 | 1.165,7 / 1.746,5 | 200 |
| `/api/faturalar/depo-karsilastirma` | 20 | 1.288,3 / 1.688,3 | 9.431,1 / 9.431,1 | 1.113,2 / 1.547 | 200 |
| `/api/sistem/yedek-saglik` | 20 | 1.359,9 / 1.673,4 | 0,4 / 0,4 | 1.361,7 / 1.673,6 | 200 |
| `/api/raporlar/depo-kar` | 20 | 1.105,4 / 1.614,8 | 0,1 / 0,1 | 1.108,4 / 1.615,6 | 200 |
| `/api/raporlar/personel-performans` | 20 | 1.135,7 / 1.497,7 | 0,2 / 0,2 | 1.136,6 / 1.499,3 | 200 |
| `/api/mobil/ozet` | 20 | 932,6 / 1.267,3 | 2,3 / 2,3 | 790,7 / 1.161,6 | 200 |
| `/api/oneriler` | 20 | 439,9 / 1.149,2 | 2,9 / 2,9 | 355,6 / 983,8 | 200 |
| `/api/siparisler/stok-yeterlilik` | 20 | 239 / 1.116,1 | 3.227,3 / 3.227,3 | 177,3 / 253,4 | 200 |
| `/api/ilaclar/uyarilar` | 20 | 315,7 / 1.105,4 | 165,9 / 165,9 | 283,4 / 1.092,4 | 200 |
| `/api/hatirlatmalar/ilac-bitis` | 20 | 645,5 / 1.012,2 | 0,3 / 0,3 | 646,6 / 1.013 | 200 |
| `/api/transferler/oneri` | 20 | 464,9 / 897,3 | 0 / 0 | 467,4 / 900,7 | 200 |
| `/api/siparisler/mevsimsel` | 20 | 319,8 / 773 | 1,7 / 1,7 | 268,1 / 662,5 | 200 |
| `/api/satislar/panel-ozet` | 20 | 342,1 / 735,9 | 3 / 3 | 302,3 / 600,2 | 200 |
| `/api/aylik-rapor/pdf` | 20 | 429,5 / 599,9 | 20,4 / 20,4 | 431,6 / 600,6 | 200 |

Karşılaştırma ve kasa akışındaki seçilmiş uçlar

| GET | n başarı | HTTP ms | Gövde KiB | Yoklama ms | Durum |
| --- | --- | --- | --- | --- | --- |
| `/api/auth/me` | 20 | 3,5 / 7 | 0,3 / 0,3 | 4,2 / 6 | 200 |
| `/api/satislar/panel-ozet` | 20 | 342,1 / 735,9 | 3 / 3 | 302,3 / 600,2 | 200 |
| `/api/faturalar/excel` | 20 | 12.794,8 / 20.596,3 | 2.065,2 / 2.065,2 | 20,7 / 210,2 | 200, TimeoutError |
| `/api/faturalar/csv` | 20 | 12.616,3 / 19.309,5 | 3.653,6 / 3.653,6 | 5,9 / 36,3 | 200, TimeoutError |
| `/api/ilaclar/ara?q=Deneme&limit=30` | 20 | 13,6 / 17,9 | 14,5 / 14,5 | 10,7 / 13,2 | 200 |
| `/api/ilaclar?limit=50&sayfa=1` | 20 | 7,6 / 27,5 | 24,2 / 24,2 | 4,6 / 8 | 200 |
| `/api/musteriler?limit=50&sayfa=1` | 20 | 6 / 8,5 | 19,2 / 19,2 | 4,5 / 5,4 | 200 |
| `/api/satislar?limit=50&sayfa=1` | 20 | 6,3 / 25,1 | 34 / 34 | 4,5 / 6,2 | 200 |
| `/api/faturalar?limit=50&sayfa=1` | 20 | 37,7 / 66,9 | 18,4 / 18,4 | 32,2 / 40,4 | 200 |
| `/api/stok-analizi` | 20 | 2.682,2 / 3.941,1 | 9.916,7 / 9.916,7 | 7,4 / 43,8 | 200 |
| `/api/stok-analizi/ozet` | 20 | 3,7 / 20 | 0,1 / 0,1 | 5,5 / 21,5 | 200 |
| `/api/bildirim-merkezi` | 20 | 6,1 / 20,2 | 1,2 / 1,2 | 3,3 / 5 | 200 |
| `/api/oneriler` | 20 | 439,9 / 1.149,2 | 2,9 / 2,9 | 355,6 / 983,8 | 200 |
| `/api/hatirlatmalar/ilac-bitis` | 20 | 645,5 / 1.012,2 | 0,3 / 0,3 | 646,6 / 1.013 | 200 |
| `/api/depo-iade/adaylar` | 20 | 378,8 / 583,5 | 741,8 / 741,8 | 340,7 / 413,8 | 200 |
| `/api/aylik-rapor/pdf` | 20 | 429,5 / 599,9 | 20,4 / 20,4 | 431,6 / 600,6 | 200 |

| Yazma | Başarı / n | HTTP ms | Gövde KiB | Yoklama ms | Durum |
| --- | --- | --- | --- | --- | --- |
| POST satis (3) | 20 / 20 | 9,4 / 29,8 | 1,3 / 1,3 | 2,4 / 14,1 | 201 |
| PUT urun | 20 / 20 | 5,4 / 45,3 | 0,5 / 0,5 | 2,3 / 29,3 | 200 |
| PUT fatura kaydet (10) | 20 / 20 | 6,7 / 8,4 | 0 / 0 | 2,3 / 5,9 | 200 |
| PUT fatura onay (10) | 20 / 20 | 9,5 / 11,8 | 0 / 0 | 2,5 / 4,1 | 200 |
| POST fatura stoga al (10) | 20 / 20 | 9,9 / 42,1 | 2 / 2 | 2,4 / 4,1 | 201 |
| POST mal kabul (10) | 20 / 20 | 10,2 / 21,8 | 2 / 2 | 2,4 / 4,3 | 201 |
| POST aktarim CSV analiz (500) | 20 / 20 | 18,2 / 30,4 | 0,8 / 0,8 | 3,8 / 16 | 200 |
| POST aktarim baslat (500) | 20 / 20 | 4.386,7 / 5.481,4 | 0,1 / 0,1 | 4.363 / 5.483,9 | 202 |
| CSV aktarim tamamlanma (500) | 20 / 20 | 5.885,2 / 7.069,7 | 1,3 / 1,3 | 4.363 / 5.483,9 | 200 |

3 kalem satış, 10 kalem fatura ve mal kabul, 500 CSV satırı. Aktarım tamamlanması 25 ms durum yoklamasıyla izlendi. İlk fatura onayları kontrol maddeleri işaretlenmediği için 409 döndü. İlk CSV arka plan işçisi, ölçüm ön yüklemesini kısıtlı ortama devraldı ve kesildi; kanca korumalı hale getirilip deneme tekrarlandı. Ayrı uzun kabul denemesinde ilk CSV başlangıcı zaman aşımına uğradı ve sonraki 19 başlangıç 409 döndü. Yedek dizini izole edilen son koşu için tabloda yeterli başarı olduğunda o seri kullanıldı. Tam fatura ihracının ek koşusunda istemci zaman aşımı 60 sn ve 2 probe ile ölçüldü. **Fatura paketleriyle birlikte**.

<details><summary>Kalan başarılı GET’ler ve ölçülemeyen adresler</summary>

| GET | n başarı | HTTP ms | Gövde KiB | Yoklama ms | Durum |
| --- | --- | --- | --- | --- | --- |
| `/api/depo-iade/adaylar` | 20 | 378,8 / 583,5 | 741,8 / 741,8 | 340,7 / 413,8 | 200 |
| `/api/musteriler/segmentler` | 20 | 239,9 / 569,2 | 1.980,9 / 1.980,9 | 178,4 / 236,9 | 200 |
| `/api/siparisler/oneri` | 20 | 137,4 / 477,8 | 0 / 0 | 152,1 / 478,4 | 200 |
| `/api/raporlar/stok-yaslandirma` | 20 | 244,7 / 313,1 | 3.004,3 / 3.004,3 | 189,4 / 249,9 | 200 |
| `/api/raporlar/kritik-stok-skt` | 20 | 126,9 / 256,8 | 76,5 / 76,5 | 115,3 / 156 | 200 |
| `/api/raporlar/kampanya-performansi` | 20 | 111,4 / 245,2 | 0 / 0 | 112,8 / 246,4 | 200 |
| `/api/musteriler/cift-kayitlar` | 20 | 111,2 / 214,2 | 0 / 0 | 112,3 / 220,7 | 200 |
| `/api/raporlar/satis` | 20 | 162,8 / 205,1 | 42,1 / 42,1 | 145,6 / 178,2 | 200 |
| `/api/kasa-kapanislari/x-raporu` | 20 | 148,4 / 191,2 | 0,5 / 0,5 | 148,9 / 190,9 | 200 |
| `/api/muhasebe/kasa` | 20 | 150,4 / 181 | 3,3 / 3,3 | 124,7 / 169,3 | 200 |
| `/api/ilac-bilgi/gezgin` | 20 | 119,7 / 163,6 | 20,7 / 20,7 | 111,3 / 129,4 | 200 |
| `/api/siparisler/oneriler` | 20 | 134,7 / 159,5 | 16,7 / 16,7 | 122,6 / 146 | 200 |
| `/api/musteriler` | 20 | 129,2 / 158,1 | 3.070,1 / 3.070,1 | 83,7 / 90,7 | 200 |
| `/api/hedefler` | 20 | 113,2 / 145,1 | 0,8 / 0,8 | 114,2 / 146,2 | 200 |
| `/api/kasa-kapanislari/ozet` | 20 | 100,4 / 123,5 | 0,3 / 0,3 | 101,6 / 125 | 200 |
| `/api/raporlar/parti-skt` | 20 | 60,1 / 117,6 | 779,4 / 779,4 | 43,7 / 52,3 | 200 |
| `/api/muhasebe/gunluk` | 20 | 79,2 / 98,1 | 2,2 / 2,2 | 73,6 / 91,1 | 200 |
| `/api/muhasebe/ozet` | 20 | 66,1 / 88,9 | 0,4 / 0,4 | 67,4 / 90,8 | 200 |
| `/api/faturalar` | 20 | 47,7 / 81 | 184,5 / 184,5 | 41,3 / 48,1 | 200 |
| `/api/satislar` | 20 | 16,4 / 80,5 | 340,6 / 340,6 | 11,8 / 84 | 200 |
| `/api/faturalar?limit=50&sayfa=1` | 20 | 37,7 / 66,9 | 18,4 / 18,4 | 32,2 / 40,4 | 200 |
| `/api/satislar/sgk-gruplari` | 20 | 48,8 / 66,4 | 0,3 / 0,3 | 50,3 / 67,7 | 200 |
| `/api/ozel-sigorta` | 20 | 43,1 / 62,9 | 0 / 0 | 43,8 / 64,9 | 200 |
| `/api/hedefler/aktif` | 20 | 58,4 / 62,6 | 0,1 / 0,1 | 59,2 / 66,3 | 200 |
| `/api/raporlar/recete-sgk` | 20 | 37,6 / 50,8 | 0 / 0 | 38,7 / 51,6 | 200 |
| `/api/raporlar/stok-degeri` | 20 | 36,7 / 47,3 | 3,5 / 3,5 | 32,9 / 38,8 | 200 |
| `/api/raporlar/doktor-bazinda` | 20 | 37,2 / 46,9 | 0 / 0 | 37,8 / 48,4 | 200 |
| `/api/raporlar/recete-defteri` | 20 | 38,6 / 45,5 | 0 / 0 | 40 / 47,3 | 200 |
| `/api/kampanyalar/skt-onerileri` | 20 | 23,7 / 43,7 | 186,5 / 186,5 | 17,3 / 23,4 | 200 |
| `/api/ilaclar/ozet` | 20 | 28,5 / 37,6 | 0,1 / 0,1 | 29,9 / 38,2 | 200 |
| `/api/kalite/imha-adaylari` | 20 | 23,1 / 29,6 | 117,9 / 117,9 | 11,3 / 13,7 | 200 |
| `/api/raporlar/yogunluk` | 20 | 12,1 / 28,6 | 3,7 / 3,7 | 8,6 / 12,7 | 200 |
| `/api/faturalar/ozet` | 20 | 14,8 / 28,1 | 1,9 / 1,9 | 12,9 / 19 | 200 |
| `/api/ilaclar?limit=50&sayfa=1` | 20 | 7,6 / 27,5 | 24,2 / 24,2 | 4,6 / 8 | 200 |
| `/api/ilaclar/ara` | 20 | 12,4 / 27,4 | 48,4 / 48,4 | 6,8 / 8,4 | 200 |
| `/api/sistem/yavas-istekler` | 20 | 6,8 / 27,4 | 26,3 / 26,3 | 3,7 / 6,3 | 200 |
| `/api/yedekleme/otomatik` | 20 | 6,7 / 27 | 1,4 / 1,4 | 4,8 / 23,5 | 200 |
| `POST satis (3)` | 20 | 8,7 / 26,9 | 1,3 / 1,3 | 2 / 3,1 | 201 |
| `/api/ilaclar/filtreler` | 20 | 20,1 / 25,6 | 0,4 / 0,4 | 21,5 / 26,5 | 200 |
| `/api/satislar?limit=50&sayfa=1` | 20 | 6,3 / 25,1 | 34 / 34 | 4,5 / 6,2 | 200 |
| `POST fatura stoga al (10)` | 20 | 10,6 / 24,8 | 2 / 2 | 2,2 / 3,5 | 201 |
| `/api/faturalar/aylik` | 20 | 18,4 / 23,4 | 4,1 / 4,1 | 15,3 / 18,6 | 200 |
| `/api/faturalar/yardim/tedarikciler` | 20 | 11,7 / 22 | 1,2 / 1,2 | 8,9 / 13,6 | 200 |
| `/api/sistem/durum` | 20 | 14,1 / 21,8 | 3,9 / 3,9 | 12,9 / 17 | 200 |
| `/api/bildirim-merkezi` | 20 | 6,1 / 20,2 | 1,2 / 1,2 | 3,3 / 5 | 200 |
| `/api/stok-analizi/ozet` | 20 | 3,7 / 20 | 0,1 / 0,1 | 5,5 / 21,5 | 200 |
| `/api/ilaclar/ara?q=Deneme&limit=30` | 20 | 13,6 / 17,9 | 14,5 / 14,5 | 10,7 / 13,2 | 200 |
| `POST mal kabul (10)` | 20 | 9,9 / 16,9 | 2 / 2 | 2,1 / 4,1 | 201 |
| `/api/capraz-satis/kurallar` | 20 | 6,1 / 15,1 | 6,1 / 6,1 | 3,7 / 4,5 | 200 |
| `/api/asistan/araclar` | 20 | 10,1 / 14,7 | 19,9 / 19,9 | 7,3 / 10,8 | 200 |
| `/api/ilac-bilgi/derma-agaci` | 20 | 9,2 / 13,2 | 2,3 / 2,3 | 8 / 10,1 | 200 |
| `PUT fatura kaydet (10)` | 20 | 6,5 / 13,1 | 0 / 0 | 2 / 2,5 | 200 |
| `/api/etkilesimler` | 20 | 5 / 12,7 | 1,6 / 1,6 | 3,3 / 4,2 | 200 |
| `/api/islem-kayitlari` | 20 | 5,9 / 11,2 | 2,5 / 2,5 | 3,7 / 4,9 | 200 |
| `/mobil/` | 20 | 8 / 11,2 | 1,5 / 1,5 | 2,4 / 3,7 | 200 |
| `/api/recete-kontrol/basvuru` | 20 | 4,5 / 11 | 5,4 / 5,4 | 2,9 / 4,5 | 200 |
| `/api/fiyat-listesi/farklar` | 20 | 7,8 / 9,7 | 0 / 0 | 8,5 / 10,1 | 200 |
| `/api/siparisler/depolar` | 20 | 6,8 / 9,6 | 4 / 4 | 4,9 / 6,9 | 200 |
| `/` | 20 | 5 / 9,1 | 8,8 / 8,8 | 2,8 / 3,3 | 200 |
| `/api/tedarikciler` | 20 | 4,7 / 8,8 | 5 / 5 | 3 / 3,9 | 200 |
| `/api/tedarikciler/vadeler/liste` | 20 | 5,5 / 8,8 | 0 / 0 | 6 / 9,5 | 200 |
| `/api/muhasebe/faturalar` | 20 | 7 / 8,7 | 0 / 0 | 8,1 / 10,4 | 200 |
| `/api/musteriler?limit=50&sayfa=1` | 20 | 6 / 8,5 | 19,2 / 19,2 | 4,5 / 5,4 | 200 |
| `/api/sistem/olcum` | 20 | 6,2 / 8,3 | 9,7 / 9,7 | 3,7 / 4,9 | 200 |
| `/api/recete-kontrol/kurallar` | 20 | 4,6 / 7,7 | 6,3 / 6,3 | 3 / 4,4 | 200 |
| `/api/bildirimler/toplu/segmentler` | 20 | 2,1 / 7,4 | 0,4 / 0,4 | 2,8 / 7,4 | 200 |
| `/api/ilaclar/ice-aktar/sablon` | 20 | 3,5 / 7,2 | 0,2 / 0,2 | 4,1 / 8,4 | 200 |
| `/api/urun-rehberi/toplu/durum` | 20 | 5,9 / 7,2 | 0,1 / 0,1 | 6,7 / 8,1 | 200 |
| `/api/medula-kopru/gelen` | 20 | 2,7 / 7,1 | 0 / 0 | 3,4 / 7 | 200 |
| `/api/auth/me` | 20 | 3,5 / 7 | 0,3 / 0,3 | 4,2 / 6 | 200 |
| `/api/asistan/durum` | 20 | 4,4 / 6,4 | 0 / 0 | 5,8 / 8 | 200 |
| `PUT urun` | 20 | 5,3 / 6,4 | 0,5 / 0,5 | 2 / 2,7 | 200 |
| `/login.html` | 20 | 4,2 / 6,2 | 3,9 / 3,9 | 2,6 / 4 | 200 |
| `/api/kalite/imhalar` | 20 | 4,3 / 6 | 0 / 0 | 5,3 / 7,6 | 200 |
| `/api/cek-senet` | 20 | 2,4 / 5,8 | 0,2 / 0,2 | 3,1 / 5,8 | 200 |
| `/api/mal-kabul` | 20 | 3 / 5,8 | 0 / 0 | 3,6 / 6,4 | 200 |
| `/api/raporlar/tedarikci-alim` | 20 | 3 / 5,5 | 0 / 0 | 4,2 / 8,4 | 200 |
| `/api/its/hareketler` | 20 | 3,8 / 5,4 | 0,1 / 0,1 | 5 / 6,8 | 200 |
| `/api/kampanyalar` | 20 | 3,6 / 5,4 | 0 / 0 | 5 / 6,7 | 200 |
| `/api/mobil-eslesme/bekleyen` | 20 | 3,1 / 5,4 | 0 / 0 | 3,6 / 7 | 200 |
| `/api/asistan/baglanti` | 20 | 3,7 / 5,3 | 0,1 / 0,1 | 4,9 / 6,6 | 200 |
| `/api/sistem/surum` | 20 | 3,9 / 5,3 | 0,1 / 0,1 | 4,9 / 6,6 | 200 |
| `/api/yedekleme/bulut` | 20 | 4,1 / 5,3 | 0,1 / 0,1 | 4,8 / 6,7 | 200 |
| `/api/raporlar/tedarikci-fiyat` | 20 | 3,7 / 5,2 | 0 / 0 | 4,6 / 6,6 | 200 |
| `/api/auth/oturumlar` | 20 | 4,1 / 5,1 | 0,3 / 0,3 | 5,7 / 6,7 | 200 |
| `/api/kalite/sicaklik` | 20 | 3,5 / 4,8 | 0,1 / 0,1 | 4,4 / 6,6 | 200 |
| `/api/aylik-rapor/ayar` | 20 | 2,4 / 4,7 | 0,1 / 0,1 | 3,3 / 5 | 200 |
| `/api/kullanicilar` | 20 | 2,9 / 4,6 | 0,6 / 0,6 | 3,4 / 5 | 200 |
| `/api/veresiye` | 20 | 3,2 / 4,6 | 0,1 / 0,1 | 4 / 4,6 | 200 |
| `/api/ayarlar` | 20 | 3,3 / 4,3 | 0 / 0 | 4,2 / 6,2 | 200 |
| `/api/mobil-eslesme/cihazlar` | 20 | 2,7 / 4,3 | 0 / 0 | 4,2 / 6 | 200 |
| `/api/kalite/geri-cagirmalar` | 20 | 3,3 / 4,2 | 0 / 0 | 4,6 / 5,9 | 200 |
| `/api/kalite/sensorler` | 20 | 3,4 / 4,2 | 0 / 0 | 4,7 / 6 | 200 |
| `/api/kamu/medula/receteler` | 20 | 3,4 / 4,2 | 0 / 0 | 4,8 / 6,1 | 200 |
| `/api/ayarlar/donem-kilidi` | 20 | 3,1 / 4,1 | 0 / 0 | 4,4 / 5,9 | 200 |
| `/api/ayarlar/doviz-kurlari` | 20 | 2,8 / 4,1 | 0,1 / 0,1 | 3,6 / 5,6 | 200 |
| `/api/auth/iki-adim` | 20 | 2,7 / 4 | 0 / 0 | 3,6 / 5,5 | 200 |
| `/api/musteriler/dogum-gunleri` | 20 | 3,1 / 4 | 0 / 0 | 3,8 / 5,1 | 200 |
| `/api/bildirim-cihazlari` | 20 | 2,6 / 3,9 | 0,1 / 0,1 | 4,1 / 5,1 | 200 |
| `/api/istekler` | 20 | 2,5 / 3,9 | 0 / 0 | 3,3 / 5,5 | 200 |
| `/api/kamu/durum` | 20 | 3,3 / 3,9 | 0,7 / 0,7 | 4,1 / 5,4 | 200 |
| `/api/raporlar/iadeler` | 20 | 2,5 / 3,9 | 0 / 0 | 2,8 / 4 | 200 |
| `/api/ilaclar/fiyat-degisenler` | 20 | 3 / 3,8 | 0 / 0 | 4,2 / 4,8 | 200 |
| `/api/kampanyalar/aktif` | 20 | 3 / 3,8 | 0 / 0 | 3,8 / 5,1 | 200 |
| `/api/ilaclar/degisenler` | 20 | 2,8 / 3,6 | 0 / 0 | 4,1 / 5,3 | 200 |
| `/api/islem-kayitlari/kaynaklar` | 20 | 2,9 / 3,6 | 0 / 0 | 3,9 / 5,4 | 200 |
| `/api/istekler/hasta-baglantisi` | 20 | 2,8 / 3,6 | 0 / 0 | 3,5 / 4,7 | 200 |
| `/api/kamu/its/kuyruk` | 20 | 3 / 3,6 | 0 / 0 | 4 / 5,5 | 200 |
| `/api/kasa-kapanislari/hareketler` | 20 | 2,7 / 3,6 | 0 / 0 | 3,9 / 5 | 200 |
| `/api/musteri-ekrani/anahtar` | 20 | 2,5 / 3,6 | 0,1 / 0,1 | 2,9 / 5,1 | 200 |
| `/api/ozel-sigorta/kurumlar` | 20 | 2,5 / 3,6 | 0 / 0 | 3 / 4,9 | 200 |
| `/api/bildirimler` | 20 | 2,2 / 3,5 | 0 / 0 | 3,1 / 4,4 | 200 |
| `/api/kasa-kapanislari` | 20 | 3 / 3,5 | 0 / 0 | 4,1 / 5 | 200 |
| `/api/nobetler` | 20 | 2,4 / 3,5 | 0 / 0 | 3,4 / 4,5 | 200 |
| `/api/sistem/ayarlar/disa-aktar` | 20 | 2,1 / 3,5 | 0,1 / 0,1 | 2,8 / 4 | 200 |
| `/api/veri-tasima/aktarimlar` | 20 | 2,5 / 3,5 | 0 / 0 | 3,1 / 5,1 | 200 |
| `/api/banka/hesaplar` | 20 | 2,1 / 3,4 | 0 / 0 | 2,8 / 5,4 | 200 |
| `/api/raporlar/kontrollu-ilac` | 20 | 2,5 / 3,4 | 0 / 0 | 3,2 / 4,6 | 200 |
| `/api/sistem/hata-raporu` | 20 | 2,6 / 3,4 | 0,2 / 0,2 | 3,3 / 4,5 | 200 |
| `/api/health` | 20 | 2,4 / 3,3 | 0 / 0 | 2,8 / 4,2 | 200 |
| `/api/muhasebe/aylik-paket/kolonlar` | 20 | 2,5 / 3,3 | 0,9 / 0,9 | 3,1 / 4,8 | 200 |
| `/api/sistem/https` | 20 | 2,6 / 3,3 | 0,1 / 0,1 | 3,6 / 4,4 | 200 |
| `/api/titck/pasif-stok` | 20 | 2 / 3,3 | 0 / 0 | 2,5 / 4,8 | 200 |
| `/api/capraz-satis/secenekler` | 20 | 1,9 / 3,1 | 0,7 / 0,7 | 2,4 / 3,7 | 200 |
| `/api/emanetler` | 20 | 2,2 / 3,1 | 0 / 0 | 2,8 / 4,5 | 200 |
| `/api/musteriler/kvkk/saklama` | 20 | 2,5 / 3,1 | 0 / 0 | 3,6 / 4,5 | 200 |
| `/api/musteriler/sadakat/ayarlar` | 20 | 2,5 / 3,1 | 0 / 0 | 3,5 / 4,7 | 200 |
| `/api/sgk/durum` | 20 | 1,8 / 3,1 | 0,2 / 0,2 | 2,1 / 4,1 | 200 |
| `/api/subeler` | 20 | 1,9 / 3,1 | 0,3 / 0,3 | 2,3 / 3,3 | 200 |
| `/api/faturalar/klasor` | 20 | 2,1 / 3 | 0 / 0 | 2,3 / 3,2 | 200 |
| `/api/hediye-cekleri` | 20 | 2,3 / 3 | 0 / 0 | 2,9 / 4,4 | 200 |
| `/api/takip/raporlar` | 20 | 2,3 / 3 | 0,1 / 0,1 | 2,6 / 3,7 | 200 |
| `/api/recete-kontrol` | 20 | 1,9 / 2,9 | 0,1 / 0,1 | 2,2 / 4 | 200 |
| `/api/recete-kontrol/ozet` | 20 | 2,1 / 2,9 | 0,1 / 0,1 | 2,5 / 4,1 | 200 |
| `/api/sayimlar` | 20 | 2,3 / 2,9 | 0 / 0 | 2,7 / 4,1 | 200 |
| `/api/sistem/duyurular` | 20 | 2,2 / 2,9 | 0 / 0 | 2,8 / 4 | 200 |
| `/api/sistem/guncelleme` | 20 | 2,4 / 2,9 | 0,2 / 0,2 | 3,1 / 3,7 | 200 |
| `/api/sistem/iki-adim-politikasi` | 20 | 2,2 / 2,9 | 0 / 0 | 3 / 4,1 | 200 |
| `/api/depo-iade` | 20 | 2,3 / 2,8 | 0 / 0 | 2,7 / 3,5 | 200 |
| `/api/e-arsiv` | 20 | 2,2 / 2,8 | 0 / 0 | 2,7 / 3,7 | 200 |
| `/api/e-arsiv/ayarlar` | 20 | 2,1 / 2,8 | 0,3 / 0,3 | 2,8 / 4 | 200 |
| `/api/musteri-gruplari` | 20 | 1,7 / 2,8 | 0 / 0 | 2,1 / 3,8 | 200 |
| `/api/siparisler` | 20 | 2,2 / 2,8 | 0 / 0 | 2,6 / 3,3 | 200 |
| `/api/sistem/ayarlar/degisiklikler` | 20 | 2 / 2,8 | 0,1 / 0,1 | 2,5 / 4,1 | 200 |
| `/api/yedekleme/otomatik/ayar` | 20 | 2 / 2,8 | 0,1 / 0,1 | 2,9 / 4,3 | 200 |
| `/api/faturalar/yardim/urun-ara` | 20 | 2 / 2,7 | 0 / 0 | 2,3 / 3,3 | 200 |
| `/api/fiyat-listesi/ileri` | 20 | 1,7 / 2,7 | 0 / 0 | 2,2 / 3,7 | 200 |
| `/api/takip/olcum-tipleri` | 20 | 2,3 / 2,7 | 0,5 / 0,5 | 2,4 / 3,3 | 200 |
| `/api/transferler/subeler` | 20 | 2,2 / 2,7 | 0,1 / 0,1 | 3,4 / 3,8 | 200 |
| `/api/belgeler/yedek-ayari` | 20 | 1,9 / 2,6 | 0 / 0 | 2,6 / 3,8 | 200 |
| `/api/faturalar/yardim/urun` | 20 | 1,3 / 2,6 | 0 / 0 | 1,7 / 3 | 200 |
| `/api/gorevler` | 20 | 1,6 / 2,6 | 0 / 0 | 2,2 / 3,9 | 200 |
| `/api/nobetler/export` | 20 | 2 / 2,6 | 0 / 0 | 2,8 / 4,1 | 200 |
| `/api/veresiye/planlar` | 20 | 2 / 2,6 | 0,1 / 0,1 | 2,5 / 3,5 | 200 |
| `/api/iadeler` | 20 | 1,8 / 2,5 | 0 / 0 | 2,3 / 3,3 | 200 |
| `/api/satislar/bekleyen` | 20 | 2 / 2,5 | 0 / 0 | 2,4 / 3,8 | 200 |
| `/api/titck/durum` | 20 | 1,7 / 2,5 | 0,1 / 0,1 | 2,2 / 3,5 | 200 |
| `/api/veri-tasima/alanlar` | 20 | 2,1 / 2,5 | 0,5 / 0,5 | 2,9 / 3,9 | 200 |
| `/api/gorevler/etiketler` | 20 | 1,7 / 2,4 | 0,1 / 0,1 | 2,2 / 3,2 | 200 |
| `/api/gun-sonu/ayar` | 20 | 1,7 / 2,4 | 0,1 / 0,1 | 1,9 / 2,6 | 200 |
| `/api/sgk/icd` | 20 | 1,8 / 2,3 | 0 / 0 | 2,1 / 3,4 | 200 |
| `/api/transferler` | 20 | 1,8 / 2,3 | 0 / 0 | 2,3 / 3 | 200 |
| `/api/gorevler/ekip` | 20 | 1,5 / 2,2 | 0,2 / 0,2 | 2 / 2,9 | 200 |
| `/api/vardiyalar/notlar` | 20 | 1,7 / 2,2 | 0 / 0 | 2,4 / 2,9 | 200 |
| `/api/giderler` | 20 | 1,4 / 2,1 | 0 / 0 | 1,8 / 2,4 | 200 |
| `/api/vardiyalar` | 20 | 1,4 / 2,1 | 0,3 / 0,3 | 1,9 / 2,7 | 200 |
| `/api/vardiyalar/bugun` | 20 | 1,4 / 2,1 | 0 / 0 | 2 / 2,9 | 200 |
| `/api/okc/ayar` | 20 | 1,1 / 1,8 | 0,1 / 0,1 | 1,4 / 2,3 | 200 |

| Adres | Neden |
| --- | --- |
| `/api/asistan/etiket-kuyrugu` | ölçülmedi · Kota, yeterli başarı yok |
| `/api/asistan/izinler` | ölçülmedi · Parametresiz yanıt 429; gereken girdi veya ayar yok |
| `/api/belgeler` | ölçülmedi · Parametresiz yanıt 400; gereken girdi veya ayar yok |
| `/api/emanetler/mutabakat` | ölçülmedi · Parametresiz yanıt 400; gereken girdi veya ayar yok |
| `/api/ilac-bilgi/karsilastir` | ölçülmedi · Parametresiz yanıt 400; gereken girdi veya ayar yok |
| `/api/ilac-bilgi/tespit` | ölçülmedi · Parametresiz yanıt 400; gereken girdi veya ayar yok |
| `/api/ilaclar/karekod` | ölçülmedi · Parametresiz yanıt 400; gereken girdi veya ayar yok |
| `/api/its/seri` | ölçülmedi · Parametresiz yanıt 400; gereken girdi veya ayar yok |
| `/api/kalite/geri-cagirma/sorgu` | ölçülmedi · Parametresiz yanıt 400; gereken girdi veya ayar yok |
| `/api/mal-kabul/uclu` | ölçülmedi · Parametresiz yanıt 404; gereken girdi veya ayar yok |
| `/api/musteri-ekrani/akis` | ölçülmedi · SSE sürekli açık |
| `/api/raporlar/envanter` | ölçülmedi · Parametresiz yanıt 400; gereken girdi veya ayar yok |
| `/api/stok-analizi/excel` | ölçülmedi · Kota, yeterli başarı yok |
| `/api/takip/olcumler` | ölçülmedi · Parametresiz yanıt 400; gereken girdi veya ayar yok |
| `/api/titck/ara` | ölçülmedi · Parametresiz yanıt 400; gereken girdi veya ayar yok |
| `/api/uts` | ölçülmedi · Kota, yeterli başarı yok |
| `/api/veri-tasima/yerel/tara` | ölçülmedi · Yerel kaynak taraması veya haricî ayar kapsamı |
| `/api/yedekleme/export` | ölçülmedi · Zaman aşımı |

</details>

### 2.2 Sunucu açılışı

| İş | Boş n=20 | Büyük n=20 |
| --- | --- | --- |
| Yeni süreç → health 200 | 31.053,9 / 43.983,4 | 31.700,6 / 64.867,9 |
| App ve bağımlılıkları | 25.657,3 / 36.903,9 | 22.765,9 / 51.751,1 |
| DB açma, mevcut şema ve göçler | 845,4 / 3.152,5 | 888,8 / 2.064,8 |
| Parti eşitleme | 10,1 / 30,4 | 59,3 / 116,8 |
| Statik özet ve HTML | 321,1 / 2.475,1 | 450,7 / 2.542 |
| Katalog modülü | 2,3 / 4,9 | 2,5 / 6,9 |
| Mobil katalog modülü | 2,3 / 86,4 | 2,3 / 7,9 |
| İlaç bilgi modülü | 2,6 / 6,7 | 10,2 / 83,9 |
| Çapraz satış veri modülü | 2,4 / 5,2 | 2,5 / 11,3 |
| Fiyat güncelleme (vadesi gelmiş kalem yok) | 0,4 / 1,2 | 0,6 / 1,5 |
| Demo denetimi | 0,1 / 0,3 | 0,1 / 0,2 |
| Otomatik yedek (kapalı) | 0,1 / 0,3 | 0,1 / 0,2 |
| Gün sonu kaydı | 0,5 / 1,4 | 0,5 / 2,5 |
| Fatura izleyici kaydı | 0,2 / 0,6 | 0,2 / 0,3 |
| Aylık rapor kaydı | 0,1 / 0,3 | 0,1 / 0,4 |
| İşlem temizleme kaydı | 0,4 / 0,7 | 0,4 / 1,3 |
| HTTPS ayarı (kapalı) | 7,8 / 152,1 | 15,1 / 106,8 |

server/index.js, HTTP, her boş koşuda yeni dosya ve büyükte güncel şema kopyası. İç içe süreler toplanmaz. Tek tek DDL, tüm kataloğu belleğe alma, aktif TLS üretimi, vadesi gelmiş toplu fiyat, ITS/Medula zamanlayıcı kaydı ve gerçek dış zamanlayıcı işleri **ölçülmedi**. Zamanlayıcı satırları yalnız kayıt maliyeti. `web/server/index.js:72–112`

### 2.3 Sunucu belleği

| Nokta | n | RSS MiB | heapUsed MiB |
| --- | --- | --- | --- |
| Açılış empty | 20 | 115,5 / 124,8 | 35,3 / 39,1 |
| Açılış large | 20 | 118,8 / 125,6 | 35,3 / 41,5 |
| Kullanım sırasında | 30 | 296,6 / 360,5 | 62 / 73,8 |
| 15 dk sonrası | 20 | 296,2 / 296,2 | 73,9 / 74,1 |

Yaklaşık 2 sn aralıkla 10 okuma ve her 5 okumada satış. Durumlar 200 × 449, POST 201 × 90, TimeoutError × 1. Koşu 15,1 dk. Son 20 okuma aynı sürecin 100 ms aralıklı örnekleri. 20 bağımsız 15 dk koşu ölçülmedi. İlk uzun koşuda günlük otomatik yedek de devreye girdi; yedeksiz kontrol koşusu ölçülmedi. RSS işçi/native payı dahil, heapUsed ana izolatındır.

| Yapı | Sınır ve içerik |
| --- | --- |
| yavasIstek.js:3–26, olcum.js:4 | 200 yavaş istek ve 5 dk gecikme. Rota sayaçları anahtar sayısına göre. |
| apiSinirlayici.js:8–34 | Dakika/20.000 anahtar. |
| oturumDeposu.js:15–37 | SQLite oturum, son yazma Map’i, 15 dk temizleme. Test sonunda 1 oturum. |
| routes/stokAnalizi.js:13–37, bildirimMerkezi.js:312–335 | 60 sn; filtre/rol/bağlantı kapsamı. Byte bazında toplam sınır ölçülmedi. |
| routes/veriTasima.js:15–22,46–50,98,263 | 150 MB analiz isteği limiti, token 1 saat, aktarım işleri en çok 100. Toplam yük ve yerel tarama Map’i üst sınırı ölçülmedi. |
| agirIs.js:4–6,22–61 | 2 işçi ve başlayan işe 5 dk. Kuyruk boyutu/bayt üst sınırı yok. |

### 2.4 SQLite, sorgu planı ve disk

| PRAGMA | Başlangıç | Aday |
| --- | --- | --- |
| journal_mode | wal | WAL koru; DELETE/FULL kıyas |
| synchronous | 1 | NORMAL mevcut; FULL dayanıklılık kıyası |
| cache_size | -2000 | -8192 KiB aday |
| mmap_size | 0 | 32 MiB aday |
| temp_store | 0 | MEMORY A/B |
| busy_timeout | 5000 | 5000; kısa bekleme yeniden deneme ile |
| wal_autocheckpoint | 1000 | 500 A/B |
| page_count | 9541 | mevcut |
| page_size | 4096 | mevcut |
| freelist_count | 0 | mevcut |
| auto_vacuum | 0 | mevcut |

| Varyant | S1 ms | S2 ms | 650 satır commit ms | WAL tepe MiB | sqlite_stat | Tekil kurulum ms |
| --- | --- | --- | --- | --- | --- | --- |
| base | 1.376,4 / 2.255 | 483,8 / 664,6 | 5,5 / 11 | 1,9 | yok | 0 |
| cache8MiB | 263,8 / 1.510,6 | 204,1 / 857,8 | 3,1 / 5,3 | 1,9 | yok | 0 |
| mmap32MiB | 167 / 361,1 | 367,1 / 586,1 | 3,1 / 5,1 | 1,9 | yok | 0 |
| tempMemory | 1.311,3 / 1.874,3 | 320,9 / 497,7 | 2,8 / 3,4 | 1,9 | yok | 0 |
| optimize | 101,5 / 203,6 | 331,7 / 534,4 | 2,7 / 4,3 | 1,9 | sqlite_stat1 | 113,8 |
| analyze | 76,5 / 175,9 | 252,3 / 410,1 | 5,9 / 20,2 | 1,9 | sqlite_stat1 | 97,6 |
| shortBusy | 788,8 / 1.224,9 | 279,4 / 435,4 | 3 / 5,9 | 1,9 | yok | 0 |
| writeFull | 757,9 / 1.690,1 | 350,7 / 561,3 | 13,5 / 25,2 | 1,9 | yok | 0 |
| checkpoint500 | 945,2 / 1.641,2 | 358,5 / 593,9 | 4,7 / 22,4 | 1,9 | yok | 0 |
| deleteJournal | 1.704,7 / 2.557 | 367,2 / 566,9 | 67,2 / 95,6 | 0 | yok | 201,4 |

S1/S2 mikrotestte `/api/hatirlatmalar/ilac-bitis` ve `/api/ilaclar/uyarilar`. 20 tekrar, sıcak OS önbelleği ve gerçek dosya kopyaları. PRAGMA kurulum maliyeti tekil. Varyantlar ardışık, aynı anda başka ölçümler koştu. ANALYZE ve optimize adayları gözlenen farklara rağmen ayar kararı için rastgele sıralı tekrar ve plan değişikliği doğrulaması ister.

| busy_timeout | 225 ms kilit altında ms | SQLITE_BUSY |
| --- | --- | --- |
| 5000 | 286,9 / 374,1 | 0 / 20 |
| 1500 | 275,2 / 332,2 | 0 / 20 |
| 50 | 111 / 275,3 | 14 / 20 |

| Sorgu | ms | EXPLAIN |
| --- | --- | --- |
| yerel gun | 27,4 / 137,1 | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` |
| UTC aralik | 0,1 / 0,2 | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=? AND tarih>? AND tarih<?)` |
| urun metin | 8,8 / 25,7 | `SCAN ilaclar` → `USE TEMP B-TREE FOR ORDER BY` |
| barkod | 0,1 / 0,1 | `SEARCH ilaclar USING INDEX sqlite_autoindex_ilaclar_1 (barkod=?)` |

İki tarih ifadesi için bugün sayım ve tutar aynı çıktı.

Başlangıçta sqlite_stat yok. Kaynakta ANALYZE/PRAGMA optimize çağrısı bulunmadı. Seed işleminden sonra WAL 38 MiB, kullanım sonu WAL 4 MiB ve DB 37,8 MiB. İlk boş sayfa 0. WAL tahsisli dosya boyutu. Uzun okuyucu checkpoint baskısı ve VACUUM A/B **ölçülmedi**. Bu fikstürde rutin VACUUM için boş sayfa kanıtı yok. Üretimde boş sayfa, serbest disk, doğrulanmış yedek ve bakım penceresiyle karar ver. [SQLite PRAGMA belgeleri](https://www.sqlite.org/pragma.html)

EXPLAIN QUERY PLAN ayrı SQL izinden. 335 rota/SQL bileşimi, aşağıda tek profilde ≥8 ms olan kaynaklı ifadeler. SQL başına zaman yalnız 20 tekrar grubuna alınanlarda var. SCAN USING INDEX dizinin tamamını dolaşabilir; SEARCH (sube_id=?) tarih aralığının kullanılmadığına işaret eder.

| Uç / iş | Kaynak | Plan | SQL ms |
| --- | --- | --- | --- |
| `/api/hatirlatmalar/ilac-bitis` | `web/server/routes/hatirlatmalar.js:64` | `SEARCH sa USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH sk USING COVERING INDEX idx_satis_kalemleri_satis_ilac (satis_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` → `USE TEMP B-TREE FOR GROUP BY` | 1.376,4 / 2.255 |
| `/api/gun-sonu/onizleme` | `web/server/routes/hatirlatmalar.js:64` | `SEARCH sa USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH sk USING COVERING INDEX idx_satis_kalemleri_satis_ilac (satis_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` → `USE TEMP B-TREE FOR GROUP BY` | 1.376,4 / 2.255 |
| `/api/bildirim-merkezi` | `web/server/routes/hatirlatmalar.js:64` | `SEARCH sa USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH sk USING COVERING INDEX idx_satis_kalemleri_satis_ilac (satis_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` → `USE TEMP B-TREE FOR GROUP BY` | 1.376,4 / 2.255 |
| `/api/ilaclar/uyarilar` | `web/server/routes/ilaclar.js:63` | `SCAN i USING INDEX idx_ilaclar_ad_nocase` → `SEARCH s USING INDEX sqlite_autoindex_ilac_stok_1 (ilac_id=? AND sube_id=?) LEFT-JOIN` → `CORRELATED SCALAR SUBQUERY 1` → `SEARCH p USING INDEX idx_ilac_partileri_ilac_sube_skt (ilac_id=? AND sube_id=?)` → `CORRELATED SCALAR SUBQUERY 2` → `SEARCH p USING INDEX idx_ilac_partileri_ilac_sube (ilac_id=? AND sube_id=?)` → `USE TEMP B-TREE FOR ORDER BY` | 483,8 / 664,6 |
| `/api/raporlar/olu-stok` | `web/server/routes/raporlar.js:703` | `MATERIALIZE son_satislar` → `SEARCH sa USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH sk USING COVERING INDEX idx_satis_kalemleri_satis_ilac (satis_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `MATERIALIZE parti_skt` → `SEARCH ilac_partileri USING INDEX idx_bm_parti_skt (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `SEARCH s USING INDEX idx_ilac_stok_sube_ilac (sube_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` → `BLOOM FILTER ON ss (ilac_id=?)` → `SEARCH ss USING AUTOMATIC COVERING INDEX (ilac_id=?) LEFT-JOIN` → `BLOOM FILTER ON p (ilac_id=?)` → `SEARCH p USING AUTOMATIC COVERING INDEX (ilac_id=?) LEFT-JOIN` → `USE TEMP B-TREE FOR ORDER BY` | 742 / 2.154,5 |
| `/api/faturalar/depo-karsilastirma` | `web/server/routes/faturalar.js:687` | `COMPOUND QUERY` → `LEFT-MOST SUBQUERY` → `SEARCH mk USING INDEX idx_mal_kabulleri_sube_tarih (sube_id=?)` → `SEARCH mkk USING INDEX idx_mal_kabul_kalemleri_kabul (mal_kabul_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` → `SEARCH t USING INTEGER PRIMARY KEY (rowid=?) LEFT-JOIN` → `UNION ALL` → `SEARCH f USING INDEX idx_bm_fatura (sube_id=?)` → `CORRELATED SCALAR SUBQUERY 2` → `SEARCH mk USING INDEX idx_mal_kabul_fatura (fatura_id=?)` → `SEARCH k USING INDEX idx_fatura_kalemleri_fatura (fatura_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` | 799,8 / 1.290,7 |
| `/api/ilaclar/disa-aktar` | `web/server/routes/ilaclar.js:63` | `SCAN i USING INDEX idx_ilaclar_ad_nocase` → `SEARCH s USING INDEX sqlite_autoindex_ilac_stok_1 (ilac_id=? AND sube_id=?) LEFT-JOIN` → `CORRELATED SCALAR SUBQUERY 1` → `SEARCH p USING INDEX idx_ilac_partileri_ilac_sube_skt (ilac_id=? AND sube_id=?)` → `CORRELATED SCALAR SUBQUERY 2` → `SEARCH p USING INDEX idx_ilac_partileri_ilac_sube (ilac_id=? AND sube_id=?)` → `USE TEMP B-TREE FOR ORDER BY` | 483,8 / 664,6 |
| `/api/ilaclar` | `web/server/routes/ilaclar.js:63` | `SCAN i USING INDEX idx_ilaclar_ad_nocase` → `SEARCH s USING INDEX sqlite_autoindex_ilac_stok_1 (ilac_id=? AND sube_id=?) LEFT-JOIN` → `CORRELATED SCALAR SUBQUERY 1` → `SEARCH p USING INDEX idx_ilac_partileri_ilac_sube_skt (ilac_id=? AND sube_id=?)` → `CORRELATED SCALAR SUBQUERY 2` → `SEARCH p USING INDEX idx_ilac_partileri_ilac_sube (ilac_id=? AND sube_id=?)` → `USE TEMP B-TREE FOR ORDER BY` | 483,8 / 664,6 |
| `/api/faturalar/depo-karsilastirma/excel` | `web/server/routes/faturalar.js:687` | `COMPOUND QUERY` → `LEFT-MOST SUBQUERY` → `SEARCH mk USING INDEX idx_mal_kabulleri_sube_tarih (sube_id=?)` → `SEARCH mkk USING INDEX idx_mal_kabul_kalemleri_kabul (mal_kabul_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` → `SEARCH t USING INTEGER PRIMARY KEY (rowid=?) LEFT-JOIN` → `UNION ALL` → `SEARCH f USING INDEX idx_bm_fatura (sube_id=?)` → `CORRELATED SCALAR SUBQUERY 2` → `SEARCH mk USING INDEX idx_mal_kabul_fatura (fatura_id=?)` → `SEARCH k USING INDEX idx_fatura_kalemleri_fatura (fatura_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` | 799,8 / 1.290,7 |
| `/api/satislar/panel-ozet` | `web/server/routes/satislar.js:554` | `SEARCH sa USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH sk USING INDEX idx_satis_kalemleri_satis_ilac (satis_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` → `USE TEMP B-TREE FOR GROUP BY` → `USE TEMP B-TREE FOR ORDER BY` | 167,2 / 828,2 |
| `/api/ilac-bilgi/gezgin` | `web/server/routes/ilacBilgi.js:37` | `SCAN i USING INDEX idx_ilaclar_ad_nocase` → `SEARCH s USING INDEX sqlite_autoindex_ilac_stok_1 (ilac_id=? AND sube_id=?) LEFT-JOIN` → `SEARCH b USING INTEGER PRIMARY KEY (rowid=?) LEFT-JOIN` → `USE TEMP B-TREE FOR ORDER BY` | 135,1 / 375,3 |
| `/api/satislar/panel-ozet` | `web/server/routes/satislar.js:605` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | 92,6 / 405,4 |
| `/api/faturalar` | `web/server/routes/faturalar.js:580` | `SEARCH faturalar USING INDEX idx_faturalar_sube_tarih (sube_id=?)` → `CORRELATED SCALAR SUBQUERY 1` → `SEARCH k USING COVERING INDEX idx_fatura_kalemleri_fatura (fatura_id=?)` → `CORRELATED SCALAR SUBQUERY 2` → `SEARCH k USING INDEX idx_fatura_kalemleri_fatura (fatura_id=?)` → `USE TEMP B-TREE FOR ORDER BY` | 49,7 / 311,7 |
| `/api/gun-sonu/onizleme` | `web/server/routes/muhasebe.js:244` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | 26,6 / 139,2 |
| `/api/bildirim-merkezi` | `web/server/routes/bildirimMerkezi.js:25` | `SEARCH satislar USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` | 24,4 / 45,9 |
| `/api/hedefler` | `web/server/routes/hedefler.js:26` | `CO-ROUTINE aylar` → `MERGE (UNION)` → `LEFT` → `MATERIALIZE satis` → `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `SCAN satis` → `USE TEMP B-TREE FOR ORDER BY` → `RIGHT` → `MATERIALIZE iade` → `SEARCH iadeler USING INDEX idx_iadeler_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `SCAN iade` → `USE TEMP B-TREE FOR ORDER BY` → `SCAN aylar` → `BLOOM FILTER ON satis (ay=?)` → `SEARCH satis USING AUTOMATIC COVERING INDEX (ay=?) LEFT-JOIN` → `BLOOM FILTER ON iade (ay=?)` → `SEARCH iade USING AUTOMATIC COVERING INDEX (ay=?) LEFT-JOIN` | 187,5 / 494,7 |
| `/api/satislar/panel-ozet` | `web/server/routes/satislar.js:588` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | 26,4 / 82,2 |
| `/api/gun-sonu/onizleme` | `web/server/gunSonuOzeti.js:34` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` | 23,9 / 49,9 |
| `/api/aylik-rapor/pdf` | `web/server/aylikRapor.js:44` | `SEARCH s USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH k USING INDEX idx_satis_kalemleri_satis (satis_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `USE TEMP B-TREE FOR ORDER BY` | 91,1 / 299,7 |
| `/api/aylik-rapor/pdf` | `web/server/routes/raporlar.js:517` | `SEARCH sa USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH sk USING INDEX idx_satis_kalemleri_satis (satis_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | 63,3 / 404,8 |
| `/api/oneriler` | `web/server/stokAnaliz.js:32` | `MATERIALIZE satis` → `SEARCH sa USING COVERING INDEX idx_satislar_sube_tarih (sube_id=? AND tarih>?)` → `SEARCH sk USING INDEX idx_satis_kalemleri_satis (satis_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `MATERIALIZE iade` → `SEARCH ia USING INDEX idx_iadeler_sube_tarih (sube_id=? AND tarih>?)` → `SEARCH sa USING INTEGER PRIMARY KEY (rowid=?)` → `SEARCH ik USING INDEX idx_iade_kalemleri_iade (iade_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `SCAN i USING INDEX idx_ilaclar_ad_nocase` → `SEARCH s USING INDEX sqlite_autoindex_ilac_stok_1 (ilac_id=? AND sube_id=?) LEFT-JOIN` → `BLOOM FILTER ON sa (ilac_id=?)` → `SEARCH sa USING AUTOMATIC COVERING INDEX (ilac_id=?) LEFT-JOIN` → `BLOOM FILTER ON ia (ilac_id=?)` → `SEARCH ia USING AUTOMATIC COVERING INDEX (ilac_id=?) LEFT-JOIN` → `USE TEMP B-TREE FOR ORDER BY` | 99,3 / 511,2 |
| `/api/kasa-kapanislari/ozet` | `web/server/routes/kasaKapanislari.js:146` | `SEARCH satislar USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` | 29,3 / 122,5 |
| `/api/aylik-rapor/pdf` | `web/server/routes/faturalar.js:687` | `COMPOUND QUERY` → `LEFT-MOST SUBQUERY` → `SEARCH mk USING INDEX idx_mal_kabulleri_sube_tarih (sube_id=?)` → `SEARCH mkk USING INDEX idx_mal_kabul_kalemleri_kabul (mal_kabul_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` → `SEARCH t USING INTEGER PRIMARY KEY (rowid=?) LEFT-JOIN` → `UNION ALL` → `SEARCH f USING INDEX idx_bm_fatura (sube_id=?)` → `CORRELATED SCALAR SUBQUERY 2` → `SEARCH mk USING INDEX idx_mal_kabul_fatura (fatura_id=?)` → `SEARCH k USING INDEX idx_fatura_kalemleri_fatura (fatura_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` | 799,8 / 1.290,7 |
| `/api/aylik-rapor/pdf` | `web/server/routes/raporlar.js:488` | `CO-ROUTINE satis_ozeti` → `SEARCH sa USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH k USING INDEX idx_satis_kalemleri_satis_ilac (satis_id=?) LEFT-JOIN` → `USE TEMP B-TREE FOR GROUP BY` → `SCAN s` → `SEARCH u USING INTEGER PRIMARY KEY (rowid=?)` → `USE TEMP B-TREE FOR GROUP BY` → `USE TEMP B-TREE FOR ORDER BY` | 116 / 430,3 |
| `/api/aylik-rapor/pdf` | `web/server/routes/muhasebe.js:49` | `SEARCH s USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH k USING INDEX idx_satis_kalemleri_satis_ilac (satis_id=?)` | ölçülmedi |
| `/api/hedefler/aktif` | `web/server/routes/hedefler.js:26` | `CO-ROUTINE aylar` → `MERGE (UNION)` → `LEFT` → `MATERIALIZE satis` → `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `SCAN satis` → `USE TEMP B-TREE FOR ORDER BY` → `RIGHT` → `MATERIALIZE iade` → `SEARCH iadeler USING INDEX idx_iadeler_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `SCAN iade` → `USE TEMP B-TREE FOR ORDER BY` → `SCAN aylar` → `BLOOM FILTER ON satis (ay=?)` → `SEARCH satis USING AUTOMATIC COVERING INDEX (ay=?) LEFT-JOIN` → `BLOOM FILTER ON iade (ay=?)` → `SEARCH iade USING AUTOMATIC COVERING INDEX (ay=?) LEFT-JOIN` | 187,5 / 494,7 |
| `/api/gun-sonu/onizleme` | `web/server/routes/bildirimMerkezi.js:25` | `SCAN i` → `SEARCH s USING INDEX sqlite_autoindex_ilac_stok_1 (ilac_id=? AND sube_id=?) LEFT-JOIN` | ölçülmedi |
| `/api/kasa-kapanislari/ozet` | `web/server/routes/kasaKapanislari.js:138` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/kasa-kapanislari/x-raporu` | `web/server/routes/kasaKapanislari.js:146` | `SEARCH satislar USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` | 29,3 / 122,5 |
| `/api/oneriler` | `web/server/oneriler.js:100` | `MATERIALIZE satilanlar` → `SEARCH sa USING COVERING INDEX idx_satislar_sube_tarih (sube_id=? AND tarih>?)` → `SEARCH sk USING COVERING INDEX idx_satis_kalemleri_satis_ilac (satis_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `SEARCH s USING INDEX idx_ilac_stok_sube_ilac (sube_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` → `BLOOM FILTER ON sa (ilac_id=?)` → `SEARCH sa USING AUTOMATIC COVERING INDEX (ilac_id=?) LEFT-JOIN` → `USE TEMP B-TREE FOR ORDER BY` | ölçülmedi |
| `/api/satislar/panel-ozet` | `web/server/routes/satislar.js:622` | `SEARCH sa USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH sk USING INDEX idx_satis_kalemleri_satis (satis_id=?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?) LEFT-JOIN` → `USE TEMP B-TREE FOR GROUP BY` → `USE TEMP B-TREE FOR ORDER BY` | ölçülmedi |
| `faturaCsv` | `web/server/routes/faturalar.js:765` | `SEARCH faturalar USING INDEX idx_faturalar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR ORDER BY` | ölçülmedi |
| `/api/gun-sonu/onizleme` | `web/server/routes/muhasebe.js:42` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` | ölçülmedi |
| `/api/oneriler` | `web/server/oneriler.js:117` | `SEARCH sa USING INDEX idx_satislar_sube_tarih (sube_id=?)` | ölçülmedi |
| `/api/oneriler` | `web/server/oneriler.js:133` | `SEARCH sa USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH sk USING INDEX idx_satis_kalemleri_satis (satis_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `USE TEMP B-TREE FOR ORDER BY` | ölçülmedi |
| `/api/kasa-kapanislari/x-raporu` | `web/server/routes/kasaKapanislari.js:215` | `SEARCH sa USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH k USING INTEGER PRIMARY KEY (rowid=?) LEFT-JOIN` → `USE TEMP B-TREE FOR GROUP BY` → `USE TEMP B-TREE FOR ORDER BY` | ölçülmedi |
| `/api/satislar/panel-ozet` | `web/server/routes/satislar.js:533` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/gun-sonu/onizleme` | `web/server/gunSonuOzeti.js:40` | `SEARCH sa USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH sk USING INDEX idx_satis_kalemleri_satis (satis_id=?)` → `USE TEMP B-TREE FOR GROUP BY` → `USE TEMP B-TREE FOR ORDER BY` | ölçülmedi |
| `/api/aylik-rapor/pdf` | `web/server/routes/muhasebe.js:42` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` | ölçülmedi |
| `/api/gun-sonu/onizleme` | `web/server/routes/muhasebe.js:255` | `SEARCH sa USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH so USING INDEX idx_satis_odemeleri_satis (satis_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/depo-iade/adaylar` | `web/server/routes/depoIade.js:49` | `SEARCH p USING INDEX idx_bm_parti_skt (sube_id=? AND skt>? AND skt<?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` → `USE TEMP B-TREE FOR LAST TERM OF ORDER BY` | ölçülmedi |
| `/api/kasa-kapanislari/ozet` | `web/server/routes/kasaKapanislari.js:29` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/gun-sonu/onizleme` | `web/server/routes/muhasebe.js:49` | `SEARCH s USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH k USING INDEX idx_satis_kalemleri_satis_ilac (satis_id=?)` | ölçülmedi |
| `/api/gun-sonu/onizleme` | `web/server/routes/muhasebe.js:226` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/gun-sonu/onizleme` | `web/server/routes/bildirimMerkezi.js:25` | `SEARCH satislar USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` | 24,4 / 45,9 |
| `/api/oneriler` | `web/server/oneriler.js:124` | `SEARCH sa USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH sk USING INDEX idx_satis_kalemleri_satis_ilac (satis_id=?)` | ölçülmedi |
| `/api/kasa-kapanislari/x-raporu` | `web/server/routes/kasaKapanislari.js:138` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/kasa-kapanislari/x-raporu` | `web/server/routes/kasaKapanislari.js:29` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/oneriler` | `web/server/oneriler.js:127` | `SEARCH sa USING INDEX idx_satislar_sube_tarih (sube_id=?)` | ölçülmedi |
| `/api/kasa-kapanislari/ozet` | `web/server/routes/kasaKapanislari.js:49` | `SEARCH sa USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH so USING INDEX idx_satis_odemeleri_satis (satis_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/kasa-kapanislari/x-raporu` | `web/server/routes/kasaKapanislari.js:49` | `SEARCH sa USING COVERING INDEX idx_satislar_sube_tarih (sube_id=?)` → `SEARCH so USING INDEX idx_satis_odemeleri_satis (satis_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/gun-sonu/onizleme` | `web/server/routes/muhasebe.js:235` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/ilaclar/filtreler` | `web/server/routes/ilaclar.js:150` | `SCAN ilaclar` → `USE TEMP B-TREE FOR DISTINCT` | ölçülmedi |
| `/api/kasa-kapanislari/x-raporu` | `web/server/routes/kasaKapanislari.js:208` | `SEARCH satislar USING INDEX idx_satislar_sube_tarih (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/ilaclar/ozet` | `web/server/routes/ilaclar.js:129` | `SCAN i` → `CORRELATED SCALAR SUBQUERY 1` → `SEARCH ilac_stok USING INDEX sqlite_autoindex_ilac_stok_1 (ilac_id=? AND sube_id=?)` | ölçülmedi |
| `/api/bildirim-merkezi` | `web/server/routes/bildirimMerkezi.js:25` | `SCAN i` → `SEARCH s USING INDEX sqlite_autoindex_ilac_stok_1 (ilac_id=? AND sube_id=?) LEFT-JOIN` | ölçülmedi |
| `/api/gun-sonu/onizleme` | `web/server/routes/bildirimMerkezi.js:25` | `SEARCH ist USING INDEX idx_bm_istek (sube_id=? AND durum=?)` → `SEARCH s USING INDEX sqlite_autoindex_ilac_stok_1 (ilac_id=? AND sube_id=?)` | ölçülmedi |
| `/api/faturalar/aylik` | `web/server/routes/faturalar.js:637` | `SEARCH faturalar USING INDEX idx_bm_fatura (sube_id=?)` → `USE TEMP B-TREE FOR GROUP BY` | ölçülmedi |
| `/api/faturalar?durum=onay_bekleyen&sirala=tarih&yon=artan` | `web/server/routes/faturalar.js:580` | `SEARCH faturalar USING INDEX idx_bm_fatura (sube_id=? AND durum=? AND mal_kabul_id=?)` → `CORRELATED SCALAR SUBQUERY 1` → `SEARCH k USING COVERING INDEX idx_fatura_kalemleri_fatura (fatura_id=?)` → `CORRELATED SCALAR SUBQUERY 2` → `SEARCH k USING INDEX idx_fatura_kalemleri_fatura (fatura_id=?)` → `USE TEMP B-TREE FOR ORDER BY` | ölçülmedi |
| `/api/oneriler` | `web/server/oneriler.js:45` | `SEARCH p USING INDEX idx_bm_parti_skt (sube_id=? AND skt>? AND skt<?)` → `SEARCH i USING INTEGER PRIMARY KEY (rowid=?)` | ölçülmedi |
| `/api/gun-sonu/onizleme` | `web/server/routes/fiyatListesi.js:86` | `SCAN i` → `SEARCH h USING INTEGER PRIMARY KEY (rowid=?)` → `CORRELATED SCALAR SUBQUERY 1` → `SEARCH fiyat_hareketleri USING INDEX idx_fiyat_hareketleri (ilac_id=?)` → `USE TEMP B-TREE FOR ORDER BY` | ölçülmedi |
| `/api/bildirim-merkezi` | `web/server/routes/fiyatListesi.js:86` | `SCAN i` → `SEARCH h USING INTEGER PRIMARY KEY (rowid=?)` → `CORRELATED SCALAR SUBQUERY 1` → `SEARCH fiyat_hareketleri USING INDEX idx_fiyat_hareketleri (ilac_id=?)` → `USE TEMP B-TREE FOR ORDER BY` | ölçülmedi |
| `/api/gun-sonu/onizleme` | `web/server/routes/hatirlatmalar.js:65` | `SEARCH sk USING INDEX idx_satis_kalemleri_ilac (ilac_id=?)` → `SEARCH sa USING INTEGER PRIMARY KEY (rowid=?)` → `CORRELATED SCALAR SUBQUERY 1` → `SEARCH ik USING INDEX idx_iade_kalemleri_kalem (satis_kalem_id=?)` | ölçülmedi |

Sık tam taramalar ve sıralamalar için önce tarih fonksiyonunu WHERE’den çıkar ve mevcut satislar(sube_id,tarih) dizinini kullan. Katalog alt dize taramasında barkod eşitliğini koru, diğerleri için FTS5 pilotu. Faturada mevcut idx_bm_fatura ile (sube_id,durum,tarih,id) adayını karşılaştır. Depo iade için (ilac_id,parti_no,mal_kabul_id) seçicilik gösterebilirse değerlendir. Fatura dizinleri **Fatura paketleriyle birlikte**. İzdeki bütün SQL sorgularının ayrı 20 tekrar süresi **ölçülmedi**.

### 2.5 Masaüstü Playwright

| Senaryo | n | Hazır ms | JS KiB | CSS KiB | JSON KiB | Long task adedi | En uzun ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| login cam | 20 | 4.644 / 6.991,2 | 131,6 / 131,6 | 7,4 / 7,4 | 7,6 / 8,7 | 1 / 4 | 174,5 / 370 |
| login hafif | 20 | 4.671,9 / 7.945,1 | 131,6 / 131,6 | 7,4 / 7,4 | 7,6 / 8,7 | 2 / 4 | 119 / 384 |
| anasayfa | 20 | 4.253,2 / 4.913,9 | 0 / 0 | 0 / 0 | 7,1 / 7,1 | 4 / 7 | 156,5 / 435 |
| satis | 20 | 2.470,4 / 4.103,4 | 0 / 0 | 0 / 0 | 0,9 / 0,9 | 2 / 5 | 215 / 480 |
| ilaclar | 20 | 1.441,8 / 2.178,9 | 7,7 / 7,7 | 0 / 0 | 2,5 / 2,5 | 2 / 4 | 109 / 464 |
| musteriler | 20 | 1.258,9 / 3.454,4 | 8,6 / 8,6 | 0 / 0 | 1,8 / 1,8 | 1 / 4 | 75 / 344 |
| faturalar | 20 | 2.138,3 / 3.069,8 | 28,9 / 28,9 | 0 / 0 | 1,6 / 1,7 | 3 / 4 | 249 / 1.278 |
| stok-analizi | 20 | 5.603,6 / 8.301,6 | 5,1 / 5,1 | 0 / 0 | 4 / 4 | 3 / 7 | 221 / 597 |
| mal-kabul | 20 | 1.079,3 / 5.325,7 | 8,4 / 8,4 | 0 / 0 | 0,4 / 0,4 | 1 / 3 | 98,5 / 148 |
| siparisler | 20 | 1.041,3 / 1.956,4 | 7 / 7 | 0 / 0 | 1,5 / 1,7 | 1 / 3 | 74 / 132 |
| tedarikciler | 20 | 633,3 / 1.116,2 | 3,2 / 3,2 | 0 / 0 | 0,4 / 0,4 | 0 / 2 | 0 / 187 |
| raporlar | 20 | 1.339,3 / 2.596,9 | 4,7 / 4,7 | 0 / 0 | 1,4 / 1,4 | 1 / 4 | 82,5 / 502 |
| analiz | 20 | 1.011,8 / 1.771,3 | 2,5 / 2,5 | 0 / 0 | 1,1 / 1,1 | 1 / 3 | 62 / 116 |
| stok | 20 | 862,3 / 1.922 | 2,6 / 2,6 | 0 / 0 | 2,3 / 2,3 | 1 / 2 | 60 / 167 |
| iadeler | 20 | 723,6 / 1.610,8 | 3,5 / 3,5 | 0 / 0 | 5,5 / 5,5 | 0 / 2 | 0 / 152 |
| gorevler | 20 | 606,7 / 1.772,5 | 2,3 / 2,3 | 0 / 0 | 0,3 / 0,3 | 1 / 2 | 55 / 122 |
| sistem | 20 | 2.322,9 / 4.334,8 | 18,4 / 18,4 | 0 / 0 | 7 / 7,7 | 5 / 8 | 271 / 476 |

JS/CSS/JSON ağdan gelen sıkıştırılmış gövde; tarayıcı cache gövdesi hariç. Cam/hafif aynı cam tasarımının iki kipi. İlk denemede 6 sn hazır olma zaman aşımı, tamamlayıcı koşuda 30 sn kullanıldı. İlk denemede zaman aşımına uğrayan sonuçlar p95 dışındadır; p95, başarılı açılışların dağılımıdır. Fiziksel GPU boya/kompozisyon ayrımı ve gerçek eczane ekran popülerliği **ölçülmedi**.

| Etkileşim | n | ms | Doğrulama |
| --- | --- | --- | --- |
| Barkod Enter → doğru yeni sepet satırı | 20 | 181,7 / 354 | Ardışık ayrı barkodlar |
| Yazma → doğru sonuç | 20 | 424,8 / 515,4 | Son input, 200 ms debounce dahil |
| Fiziksel USB ve klavye event-to-paint | 0 | ölçülmedi | Donanım ve paint işaretleyicisi yok. |

| 200 geçiş ve GC | Önce | Son | Ara ortanca / p95 |
| --- | --- | --- | --- |
| JS heap MiB | 2,8 | 6,3 | 4,8 / 6,2 |
| CDP DOM düğümü | 2.738 | 34.099 | 19.201 / 32.531 |
| Bağlı eleman | 876 | 877 | 876 / 877 |

Tek 200 geçiş denemesinde her 10 geçiş sonrası GC, toplam 20 ara örnek. 20 bağımsız tam gezinme koşusu ölçülmedi. Son ekran ve başlangıç ekranı ana sayfa; gizli taslak kullanılan ayrı koşu gerekir.

### 2.6 Statik dosyalar ve Coverage

| Kaynak | Identity KiB | gzip KiB | Brotli KiB | gzip ms | Brotli ms | Cache-Control | ETag tekrar |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `/` | 8,8 / 8,8 | 2,3 / 2,3 | 2,3 / 2,3 | 3,1 / 5,4 | 2,8 / 11,2 | no-cache | 304 |
| `/login.html` | 3,9 / 3,9 | 1,3 / 1,3 | 1,2 / 1,2 | 1,5 / 2,4 | 2,7 / 4,3 | no-cache | 304 |
| `/mobil/` | 1,5 / 1,5 | 0,6 / 0,6 | 0,5 / 0,5 | 4,4 / 5,3 | 4,3 / 5,1 | no-cache | 304 |
| `/mobil/mobil.js` | 104,7 / 104,7 | 31,9 / 31,9 | 32,4 / 32,4 | 6,4 / 9,4 | 6,6 / 10,4 | no-cache | 304 |
| `/mobil/sw.js` | 2 / 2 | 0,9 / 0,9 | 0,9 / 0,9 | 2,6 / 3,5 | 3 / 3,7 | no-cache | 304 |
| `/js/app.js` | 45,3 / 45,3 | 13 / 13 | 13,6 / 13,6 | 3,8 / 5,7 | 4,1 / 7,3 | no-cache | 304 |
| `/css/style.css` | 74,4 / 74,4 | 15,6 / 15,6 | 16,6 / 16,6 | 6,6 / 9,1 | 7,5 / 10,8 | no-cache | 304 |
| `/js/app.js?v=0dbabde42c` | 45,3 / 45,3 | 13 / 13 | 13,6 / 13,6 | 4,9 / 11,3 | 4,5 / 7,6 | public, max-age=31536000, immutable | 304 |

| Dosya grubu | Adet | Toplam KiB | En büyükleri |
| --- | --- | --- | --- |
| Font | 4 | 144,1 | `fonts/bricolage-grotesque-latin.woff2` 75,1 KiB, `fonts/bricolage-grotesque-latin-ext.woff2` 30 KiB, `fonts/manrope-latin.woff2` 24,3 KiB |
| Görsel | 7 | 117,7 | `mobil/ikonlar/appstore-1024.png` 52,5 KiB, `mobil/ikonlar/ikon-512.png` 26 KiB, `mobil/ikonlar/ikon-maskable-512.png` 20,6 KiB |

| İlk KPI Coverage | n | Kullanılmayan % |
| --- | --- | --- |
| js | 20 | 68,3 / 68,3 |
| css | 20 | 83,7 / 83,7 |

Masaüstü 30, giriş 3, mobil 9 betik. Erken hafifKip ve tema-başlangıç; sonda API/UI, ortak yardımcılar, görünümler, bildirim ve app.js (web/public/index.html:7–16,102–129). Coverage, V8 ve CSS kaynak konumu aralıklarının kapsamını ölçer; bu oranlar statik dosyanın ağ boyutunu göstermez. statik.js:34–86 query string içerik sürümü, 1 yıl immutable, font/görsel 7 gün, HTML/SW no-cache, sürümsüz betik ETag. app.js:86 gzip/br. Gerçek OCR ilk indirme ve yüklenen ürün görselleri **ölçülmedi**.

### 2.7 Telefon 390 px

| Senaryo | n | Hazır ms | JS KiB | CSS KiB | JSON KiB | Long task adedi | En uzun ms |
| --- | --- | --- | --- | --- | --- | --- | --- |
| mobil ilk ozet | 20 | 3.650,5 / 7.116,3 | 176,3 / 176,3 | 9,7 / 9,7 | 16,2 / 23,4 | 5 / 7 | 333 / 702 |
| mobil ozet | 20 | 1.840,5 / 2.818,1 | 0 / 0 | 0 / 0 | 8,2 / 15,2 | 2 / 4 | 170,5 / 466 |
| mobil hizli-satis | 20 | 1.236 / 2.057,6 | 0 / 0 | 0 / 0 | 14,3 / 21,6 | 2 / 3 | 208,5 / 502 |
| mobil urunler | 20 | 1.108 / 2.157,5 | 0 / 0 | 0 / 0 | 16,2 / 23,4 | 2 / 4 | 179 / 383 |
| mobil fatura-tara | 20 | 1.149,6 / 1.829,4 | 0 / 0 | 0 / 0 | 14,7 / 21,8 | 3 / 3 | 267,5 / 421 |
| mobil bildirim | 20 | 1.119,1 / 2.174 | 0 / 0 | 0 / 0 | 7,9 / 15,1 | 3 / 4 | 180,5 / 267 |
| mobil profil | 20 | 1.017,6 / 2.109,7 | 0 / 0 | 0 / 0 | 7,6 / 15 | 2 / 3 | 149,5 / 310 |

İlk özet önceden API ile giriş yapılmış temiz bağlamda. Şifre/QR uçtan uca giriş, pil ve gerçek cihazdaki ağ **ölçülmedi**.

| Davranış | Kanıt ve sonuç |
| --- | --- |
| SW | mobil/sw.js:3–39 network-first kabuk, API pas geçilir. eczanem-mobil-v80, tanıda 22 Cache Storage kaydı; eski cache silinir. |
| Kuyruk | mobil.js:301–315, 60 sn; aktif/ görünür ve bekleyen kuyruk varsa. Çevrimdışı durumda sağlık çağrısı. |
| Eşleşme | mobil.js:615–635, 2 sn koşullu yoklama. |
| Fatura | mobil-islemler.js:2225, okunuyor iken 4 sn. Teorik kesintisiz 900 istek/saat. Fatura paketleriyle birlikte. |
| Rozet | mobil.js:1982–1993 uygun rota geçişinde yenileme. Ekran geçişi arttıkça ilgili ağ çağrısı artar. |

### 2.8 Etiket programı

| Python 3.15.2 | n | Ortanca / p95 | Yöntem |
| --- | --- | --- | --- |
| data import süreç dahil | 20 | 1.865,1 / 3.043,3 | Yeni süreç, -B -X importtime |
| run_app import süreç dahil | 20 | 2.442,4 / 5.507,2 | Yeni süreç, main çağrılmadı |
| load_drug_list | 20 | 122,2 / 194,1 | 2,4 MiB gerçek JSON; 20.000 ilaç |
| search_drugs geniş / tam | 20 | 67,9 / 325,2 · 37 / 76,3 | Yüklenmiş liste, arama ve sıralama |
| Veri ve arama çalışma kümesi MiB | 20 | 35,6 / 36,5 | Windows GetProcessMemoryInfo; Tk yok |
| 3 etiket PDF | 0 | ölçülmedi | ModuleNotFoundError("No module named 'reportlab'", name='reportlab') |
| Tk gizli başlatma ve idle | 20 | 15.264 / 17.695,9 | Gizli pencere, Medula dinleyicisi kapalı, ekran 1920×1080 |
| Tk gizli önizleme | 20 | 25,5 / 453,7 | Doğrudan callback ve update_idletasks; 150 ms debounce hariç |
| Tk gizli arama | 20 | 33,3 / 51 | Doğrudan callback ve update_idletasks; debounce hariç |
| Tk çalışma kümesi MiB | 20 | 74,3 / 83,6 | Gizli pencere, çalışma kümesi |
| Tk görünür ilk çizim ve sürücü | 0 | ölçülmedi | Canlı pencere/print sürücüsü kullanılmadı. |
| PyInstaller onedir/onefile/UPX | 0 | ölçülmedi | Paketli ikili, PyInstaller ve UPX yok. |

data.py:344–356,406–440 JSON ve her sorguda tam liste normalleştirmesi. main.py:42–47,1698,2024–2080 arama/önizleme 150 ms; pano aktif 800 ms, boşta 3 sn. label_pdf.py:569–616,686 PDF ve yazıcı gönderimi ayrı. eczane_etiket.spec:42–64 klasör/UPX kapalı, tek dosya UPX açık isteği ve geçici açma. Kurulum zaten klasör biçiminde. Aynı imza, bağımlılık ve Defender koşulunda üç yapı karşılaştırılmalı.

### 2.9 Kurulum ve arka plan

| Konu | Kanıt | Ölçüm |
| --- | --- | --- |
| Açılış | kurulum/sihirbaz/eczam.iss:107–112 kullanıcı başlangıç kısayolu wscript ile VBS çağırır. | Kısayol → sağlık ölçülmedi, doğrudan Node Bölüm 2.2. |
| Gizli konsol ve tekrar | eczam-gizli-baslat.vbs:4 pencere 0; eczam-sunucu.bat:3–16 paketli Node, 5 MB civarı log, 5 sn tekrar. | 5 sn kod aralığı; gerçek yeniden başlama ölçülmedi. |
| Durdurma | web/server/index.js:18–52 250 ms bayrak kontrolü, 3 sn kapanış yarışı ve WAL TRUNCATE. | Gerçek kapanış, çift örnek ve uzun bağlantı ölçülmedi. |
| Defender | Get-MpComputerStatus erişimi reddedildi. | web/data ve node taraması ölçülmedi. |
| Güç | powercfg Dengeli. | Yüksek performans ve uyku dönüşü A/B ölçülmedi. |

Yükseltilmiş Defender Performance Analyzer ile önce web/data ve kurulu Node yolunun etkisini ayır. Kurulum Node 24.23.0 paketliyor (kurulum/sihirbaz/paket-hazirla.ps1:13), bu koşu 24.22.0 ile yapıldı; sürüm kıyası ölçülmedi. Fayda kanıtlanırsa yönetici onayıyla yalnız güvenilen, ACL korumalı dar veri alt dizininde süreli ve geri alınabilir dışlama pilotu. Node süreci veya bütün klasör dışlaması, içe alınan veya çalıştırılan dosyalar için tarama kapsamını daraltır. Kurulum varsayılan olarak dışlama eklemez. Güç A/B’de uyku dönüşü ve enerji ölçülür. [Defender Performance Analyzer](https://learn.microsoft.com/en-us/defender-endpoint/performance-analyzer-reference)

## 3. Bulgular

**En yavaş 10 geçerli HTTP sonucu**

- `/api/faturalar/excel` 12.794,8 / 20.596,3 ms, 2.065,2 / 2.065,2 KiB, eşzamanlı yoklama 20,7 / 210,2 ms. İşçide fatura başına kalem çekimi ve tamponlu XLSX. **Fatura paketleriyle birlikte**. `web/server/routes/faturalar.js:765–815`.
- `/api/faturalar/csv` 12.616,3 / 19.309,5 ms, 3.653,6 / 3.653,6 KiB, eşzamanlı yoklama 5,9 / 36,3 ms. İşçi zaten mevcut; fatura başına kalem çekimi ve tam dosya maliyeti. **Fatura paketleriyle birlikte**. `web/server/routes/faturalar.js:765–825`.
- `/api/raporlar/urun-tipi` 4.042,9 / 6.886,6 ms, 0,5 / 0,5 KiB, eşzamanlı yoklama 4.043,8 / 6.886,9 ms. Geniş satış/kalem birleşiminde gruplama, küçük JSON’a rağmen uzun SQL. `web/server/routes/raporlar.js:616`.
- `/api/raporlar/kar-zarar` 1.596,3 / 4.965,1 ms, 83 / 83 KiB, eşzamanlı yoklama 1.397,5 / 4.936,3 ms. Satış özeti geniş dönemde ana olay döngüsünde çalışıyor. `web/server/routes/raporlar.js:455`.
- `/api/stok-analizi` 2.682,2 / 3.941,1 ms, 9.916,7 / 9.916,7 KiB, eşzamanlı yoklama 7,4 / 43,8 ms. Hesaplama zaten salt okunur işçide. Kullanıcı sonuç beklerken kasa probe düşük. İşçi hazırlığı, toplu sorgular ve sonuç kopyası maliyet adayları. `web/server/routes/stokAnalizi.js:101 ve web/server/agirIsci.js:9–26`.
- `/api/raporlar/olu-stok` 987,4 / 3.803,3 ms, 955,8 / 955,8 KiB, eşzamanlı yoklama 742,2 / 1.278,9 ms. Toplu sorgu zaten var. Son satış ve parti CTE materyalizasyonu ve sıralama maliyeti büyüyor. `web/server/routes/raporlar.js:679`.
- `/api/raporlar/abc` 1.133,3 / 3.579,2 ms, 1.658,7 / 1.658,7 KiB, eşzamanlı yoklama 918,3 / 1.924,4 ms. Ürün bazında hesap ve geniş liste; SQL/serileştirme ayrı profillenecek. `web/server/routes/raporlar.js:510`.
- `/api/gun-sonu/onizleme` 1.539,1 / 3.306,4 ms, 3,1 / 3,1 KiB, eşzamanlı yoklama 1.314,7 / 3.279 ms. Yerel tarih fonksiyonu ve birden çok senkron rapor. `web/server/gunSonuOzeti.js:24`.
- `/api/ilaclar/disa-aktar` 1.237,4 / 3.167,8 ms, 1.411,5 / 1.411,5 KiB, eşzamanlı yoklama 869,7 / 1.566,2 ms. Katalog okuma ve CSV üretimi ana istek yolunda. `web/server/routes/ilaclar.js:189`.
- `/api/musteriler/disa-aktar` 1.378 / 3.124,8 ms, 501,4 / 501,4 KiB, eşzamanlı yoklama 941,6 / 2.066,2 ms. Tam müşteri verisi ve CSV hazırlığı kasayı bekletiyor. `web/server/routes/musteriler.js`.

**Diğer bulgular**

- **İlk KPI.** gosterge.js:208–235 ilk KPI’yı destek kartlarıyla aynı Promise.all içinde bekletiyor. Panel 342,1 / 735,9 ms, cam giriş 4.644 / 6.991,2 ms. Fatura kartları **Fatura paketleriyle birlikte**.
- **Aday taramaları.** hatirlatmalar.js:35–92 ve depoIade.js:23–65 aday başına SQL. HTTP 645,5 / 1.012,2 ve 378,8 / 583,5 ms. Çok sayıda ucuz sorgu birlikte kasayı geciktirebilir.
- **Bellek.** 15 dk RSS 296,2 / 296,2 MiB ve heap 73,9 / 74,1 MiB. agirIs.js:23–53, routes/stokAnalizi.js:13–36 ve routes/veriTasima.js:15–22 işçi, önbellek ve tampon izolasyon adayları.
- **Açılış.** Büyük DB 31.700,6 / 64.867,9 ms, require app 22.765,9 / 51.751,1 ms, statik 450,7 / 2.542 ms. app.js:1–63,121 ve statik.js:37–48. Senkron disk işi ve VM beklemesi birlikte.
- **Görsel yük.** gosterge.css:21,158,163; cam.css:29,48,99,143; style.css:207,805,898; mobil.css:64,181,203,218,287. 18–22 px blur ve bazı sürekli mobil animasyonlar açık. Hafif 4.671,9 / 7.945,1 ms. Gerçek GPU boya etkisi ölçülmedi.
- **Tk araması.** data.py:344–356,406–440 geniş arama 67,9 / 325,2 ms ve JSON 122,2 / 194,1 ms. Aramada ürün adları tekrar normalize ediliyor. Arayüzde buna 150 ms debounce ekleniyor.
- **Gezinmede ayrılmış DOM.** 200 geçişte bağlı elemanlar 876 → 877, CDP DOM düğümleri 2.738 → 34.099, JS heap 2,8 → 6,3 MiB. web/public/js/views/gosterge.js:560–566,607–616 iki document keydown kapanışını ancak sonraki tuş olayında kaldırıyor. Tuşsuz gezinmede bu kapanışlar eski paneli tutabilir. Heap snapshot ve dinleyici sayısı ile baskın yolu doğrula. app.js:397–440 mevcut taslak saklama davranışı korunur.
- **Aktarım kabulü.** 500 satır 4.386,7 / 5.481,4 ms. routes/veriTasima.js:205–234,255–300 işçi öncesi senkron hazırlık/yedek yolu. Yedek ve işçi sürelerini ayrı izle.

## 4. Öneriler

Puanlar **etki / emek / risk**, 1 düşük, 5 yüksek. Etki önceliklendirme puanıdır. Sayısal performans hedefleri Bölüm 5'tedir.

### Hızlı kazanç (1 PR)

| Öneri | Puan | Uygulama kararı |
| --- | --- | --- |
| Ana sayfa KPI ve destek kartları | 5 / 2 / 2 | Satış ve ilaç özetleri hazır olur olmaz çiz. Stok, öneri ve ekip kartlarını bağımsız beklet. Fatura kartları **Fatura paketleriyle birlikte**. |
| Yerel gün için UTC yarı açık sınır | 5 / 2 / 3 | Mevcut şube+tarih dizinini kullanarak `date(tarih, ?)` filtresini değiştir. Grup etiketi yerel gün kalır. İade ve gece yarısı doğruluğunu test et. |
| Açılışta statik manifest | 4 / 2 / 2 | Kurulum derlemesinde içerik özeti. Geliştirmede canlı hesaplama yedeği ve eski kurulumdan geçiş denetimi. |
| POS ve hafif kip | 4 / 2 / 2 | Ölçülmüş giriş/çizim gecikmesine göre arama isteğini iptal et veya efektleri azalt. Barkod tam eşleşmesini ve kontrası koru. |
| Telefon boşta yoklaması | 3 / 2 / 2 | Görünmeyen sekmede çalışma durur, görünürken ihtiyaç varsa tek tazeleme. Fatura **Fatura paketleriyle birlikte**. |

### Orta

| Öneri | Puan | Uygulama kararı |
| --- | --- | --- |
| İlaç bitişi ve depo iade kaynaklarını toplu çöz | 5 / 3 / 3 | Son satış, iade, son uyarı ve parti kaynağını aday kümesinde toplu al. |
| Katalog CSV akışı ve eski tam liste | 5 / 3 / 3 | Etkileşimli tüketicilerin mevcut sayfalı sözleşmesini doğrula. CSV'yi işçide akıt. Parametresiz eski istemcileri uyumluluk sürecine al. |
| Fatura depo kıyası | 5 / 3 / 3 | Özet, ayrıntı sayfası ve tam dosya aynı hesaplardan çıkar. **Fatura paketleriyle birlikte** 11–15, 23, 25, 29. |
| Varlık bütçesi | 3 / 3 / 2 | Küçük resim, gerekli font/karakter alt kümesi, ayrı dinamik paket ve içerik özeti. Boyutları Türkçe glif ve kurulum güncellemesiyle doğrula. |
| SQLite bakım ve bellek sınırları | 4 / 3 / 3 | `PRAGMA optimize` adayını seçici dene. Önbellek giriş/bayt bütçesi, aktarım token kotası, WAL telemetrisi. Dayanıklılık ve uzun okuyucu testi. |
| Tk arama ve kurulum açılışı | 3 / 3 / 2 | Normalize metni katalog değişiminde yenile. Mevcut onedir yolunu tek dosya ve UPX ile ölç. Güncelleyiciyle sağlık ve temiz kapanış. |

### Büyük (mimari)

| Seçenek | Puan | Karar ve karşılaştırma |
| --- | --- | --- |
| Kalıcı salt okunur işçi havuzu | 5 / 4 / 3 | Mevcut iş başına spawn ile önce 1, sonra 2 kalıcı işçiyi karşılaştır. Kuyruk ve byte sınırı, iptal, snapshot kapanışı. Aynı olay döngüsündeki `DatabaseSync` bağlantı havuzu eşzamanlı yürütme sağlamaz. Kalıcılık spawn maliyetini azaltabilir ve sürekli RSS'yi yükseltebilir. |
| Tek yazıcı kuyruğu | 4 / 5 / 5 | Yazıcı rekabeti ölçülürse satış önceliği ve sonuç sadece commit sonrası. İçe aktarımı küçük işlemlere ayırmanın atomiklik bedelini tart. Kısa bekleme tekrar gerektirir, uzun senkron bekleme ana olay döngüsünü tutabilir. |
| Sürümlü sunucu önbelleği | 3 / 3 / 3 | Şube, rol, filtre, zaman ve veri nesli anahtarı; birleştirilmiş yeniden hesap ve byte kotası. Hız, isabet oranına bağlı. Bildirimlerdeki mevcut 60 sn yapıyı koru. |
| Şube/gün/ürün ve ay özet tabloları | 5 / 5 / 5 | Hâlâ ağır kalan raporlar için gölge tablo. Tetikleyici anlık tutarlılık verir, yazmayı ve WAL'ı büyütür. Gecelik hesap daha basit, gün içi tazeliği düşürür. İptal, iade, taşıma/geri alma, göç ve yeniden üretim ham defterle kuru karşılaştırılsın. Fatura özeti **Fatura paketleriyle birlikte**. |
| FTS5 araması | 3 / 4 / 3 | Gömülü SQLite derleme bayrağını doğrula. Türkçe normalizasyon, kısa alt dize, sıralama ve eşit barkod testi. Yerleşik FTS5 varsa yeni paket yok. |
| Sanal listeleme | 3 / 4 / 3 | Yalnız ölçülen uzun listede, örneğin stok analizi. Mevcut API sayfalaması korunur. Odak, ekran okuyucu, seçilen satır, yazdırma ve sayfa içi arama etkilerini test et. |
| Kritik betikleri tek pakette birleştirme | 3 / 4 / 3 | Yeni paket eklemeden açık sıralı Node derleme betiği, güvenli ayırıcı, CSP ve çeviri. Kritik kabuk ve özellik grubu ayrı profillenir. Tek paketin önbellek geçersizliği ve ayrıştırma bedeli karşılaştırılır. |
| Windows hizmeti | 3 / 4 / 4 | Oturum açılmadan çalışması gereken yerlerde hizmet uyumlu barındırıcı, en az yetkili hesap, veri/sertifika ACL, güncelleme ve geri alma. Kısayol ile hizmet karşılaştırması hazır olma, kurtarma ve RSS ile yapılır. |

**Eczacı kararı.** Native FTS eklentisi, üçüncü taraf hizmet sarmalayıcı, ek görsel codec veya sanal liste kütüphanesi yeni bağımlılık olur. Temel plan ve ilk pilotlar bunları gerektirmez. Node sürümünde destekli hattı kurulum ve CI'da eşleştir. `--max-old-space-size=192` ve `256` adaylarını toplu dışa aktarım, PDF, uzun oturum ve GC ile dene. Bu bayrak V8 old space'i sınırlar; işçi, SQLite, tampon ve süreç RSS'sini ayrıca ölç. [Node CLI belgeleri](https://nodejs.org/api/cli.html#--max-old-space-sizesize-in-mib)

## 5. Hedefler

Değerler büyük dosya verisi ve referans 4 GB Windows cihazı için p95 hedefleridir. En uzun görev, WAL ve bütünlük koşulları ayrıca sınanır.

| Kapsam | Hedef |
| --- | --- |
| HTTP | `auth/me` ≤35 ms; ürün ara ≤120 ms; satış panel özeti ve sayfalı ürün/müşteri/satış/fatura ≤180 ms, sayfa JSON ≤100 KiB; diğer küçük GET ≤250 ms. Gün sonu, ilaç bitişi, iade adayları ≤350 ms; stok analizi ≤750 ms; fatura kıyas ilk 50 satır ≤500 ms ve ≤150 KiB; CSV/XLSX ≤5 sn; yedek ≤8 sn. |
| Yazma ve yarış | Satış 3 kalem, ürün düzenleme ≤150 ms. Fatura kaydet, onay, stoğa alma ile bağımsız mal kabul 10 kalemde ayrı ayrı ≤300 ms. CSV 500 analiz ≤400 ms, kabul ≤500 ms, sonuç ≤3 sn. Eşzamanlı auth p95 ≤100 ms; normal yükte hiçbir olay döngüsü gecikmesi >200 ms. |
| Başlangıç | Boş ≤1,5 sn, büyük ≤2,5 sn; DB aç/göç ≤650 ms, parti ≤100 ms, statik ≤75 ms, fiyat ≤30 ms, katalog ≤50 ms, ilk zamanlayıcı kayıtları toplam ≤50 ms. |
| Node ve SQLite | Açılış RSS ≤150 MiB, heap ≤60 MiB; 15 dk RSS <250 MiB, heap ≤100 MiB. Daraltılan SQL p95 en az %20 düşer ve satış p95 en çok %10 artar. WAL tipik ≤16 MiB, uzun okuyucuda ≤64 MiB, sonrasında ≤16 MiB. Boş sayfa oranı %20 altında ise rutin VACUUM yok. |
| Desktop ve varlıklar | Giriş→KPI <1,5 sn; 15 ekran ilk ziyaret ≤1,5 sn ve sıcak geçiş ≤750 ms. İlk sayfa sıkıştırılmış JS ≤275, CSS ≤100, JSON ≤100 KiB. İlk KPI'ya kadar ≤2 uzun görev ve tek görev ≤100 ms. Barkod ≤100 ms, arama son tuş→sonuç ≤300 ms ve klavye paint ≤50 ms. |
| DOM, statik ve mobil | 200 geçiş+GC sonrası heap artışı ≤10 MiB, DOM ≤%10 artış. Kabuk ≤28 betik; font ve dekoratif görsel ayrı ayrı ≤100 KiB. Versioned tekrar indirme 0 gövde baytı. Giriş Coverage senaryosunda kullanılmayan JS ≤%65, CSS ≤%85. 390 px ilk özet ≤1,8 sn, geçiş ≤800 ms, uzun görev ≤100 ms. Boşta ≤1 istek/dk, gizli sekmede fatura yoklama 0; SW kabuk ≤500 KiB. Telefon ekranı açık/kapalı A/B'de 30 dk uyanma veya enerji ≥%20 azalır. |
| Tk ve kurulum | Kurulu ilk çizim ≤2 sn, 20 bin JSON p95 ≤120 ms, arama ve önizleme ≤220 ms, 3 etiket PDF ≤250 ms, çalışma kümesi ≤120 MiB. Kısayoldan sağlık ≤4 sn, temiz durma ≤4 sn, tek sunucu örneği. |

## 6. Kalıcı hız bekçisi

PR kapısı 20 tekrar, gerçek dosya, sabit fixture ve temel yoklama normalizasyonu kullanır. Başarısız koşu gövde baytları, hata sayısı, sorgu planı ve sürümle kaydolur. Gecelik veya sürüm öncesi fiziksel 4 GB/HDD koşusu Bölüm 5'in mutlak hedeflerini kullanır.

| Test | Bütçe ve denetim |
| --- | --- |
| `web/tests/hiz-butcesi.test.js` (yeni) | auth 35, arama 120, panel 180 ms. Sayfalı ürün/müşteri/satış/fatura 180 ms ve 100 KiB. |
| `web/tests/paralel-istek.test.js` | İlac bitişi, gün sonu, iade adayları, tam katalog CSV, fatura kıyas/dışa aktarım sırasında probe ≤100 ve olay döngüsü ≤200 ms. |
| `web/tests/rapor-hiz.test.js`, `web/tests/oneri-hiz.test.js` | Ölü stok 450, öneriler 350, stok analizi ilk sayfa 750 ms, doğru sonuç, dizin aralığı ve sorgu sayısı. |
| `web/tests/hiz-yazmalar.test.js`, `web/tests/db-wal.test.js` | Bölüm 5 yazma bütçeleri, yarışta satış/parti/cari bütünlüğü, WAL 16/64 MiB ve kesinti/geri alma. |
| `web/tests/hiz-acilis.test.js`, `web/tests/hiz-bellek.test.js` | 1,5/2,5 sn startup ve 15 dk RSS <250 MiB, heap ≤100 MiB; test dışında DB temizliği. |
| `web/e2e/hiz-butcesi.spec.js`, `web/e2e/bellek.spec.js` | KPI 1,5 sn, 15 ekran, barkod 100 ms, arama 300 ms, 200 geçiş+GC ve taslak/odak koruma. |
| `web/e2e/mobil.spec.js`, `web/tests/statik.test.js` | 390 px ilk özet 1,8 sn, geçiş 800 ms, SW güncelleme ve çevrimdışı, cache/codec/asset sınırı, gizli ekran yoklama 0. |
| `tests/test_etiket_hiz.py`, `kurulum/sihirbaz/deneme.ps1` | Tk içe aktarma, kaynak/paket ilk çizim, arama, önizleme, PDF, 20 başlat/durdur, sağlık ≤4 sn, tek süreç. |

## 7. İŞ PAKETLERİ

Her paket bir PR'dır. Bağımlılık alanı deney altyapısının veya önceki kod değişikliğinin gerekli olduğu durumda doludur.

### PAKET 01: Dosya verisi ve ölçüm kapısı
- Bağımlı: yok
- Dosyalar: `web/tests/hiz-fiksturu.js`, `web/tests/hiz-butcesi.test.js`, `web/tests/hiz-acilis.test.js`, `.github/workflows/ ilgili CI işi`
- Yapılacak: 1. Tek işlemli sentetik disk fikstürü. 2. Ayrı HTTP istemcisi, 20 tekrar ve byte/probe. 3. Kısa PR ve fiziksel sürüm kapısı.
- Ölçüt: Mevcut 5.000 ürün fikstürü → 20.000+ ürün, 180.000 kalem ve her uçta 20 başarı; fixture sayım ve istatistik testi.
- Kabul testleri: web/tests/hiz-butcesi.test.js gerçek dosya ve sayımları; web/tests/hiz-acilis.test.js 200 hazırlık noktası ve süreç temizliğini denetler.
- Riskler: Paylaşımlı CI oynaklığı; mutlak eşikler sabit Windows koşusunda değerlendirilir.

### PAKET 02: Satış özetinde tarih dizini
- Bağımlı: 01
- Dosyalar: `web/server/zaman.js`, `web/server/routes/satislar.js`, `web/server/gunSonuOzeti.js`, `web/server/netCiro.js`, `web/tests/rapor-hiz.test.js`
- Yapılacak: 1. Yerel günün yarı açık UTC sınırını üret. 2. Pahalı tarih WHERE ifadelerini değiştir. 3. Plan ve referans çıktı karşılaştır.
- Ölçüt: Gün sonu 1.539,1 / 3.306,4 ms, panel özeti 342,1 / 735,9 ms → p95 350/180 ms ve probe ≤100 ms. 20 dosya DB sorgusu ve eşzamanlı probe.
- Kabul testleri: web/tests/rapor-hiz.test.js gece yarısı/iade/şube; web/tests/paralel-istek.test.js kasa.
- Riskler: Saat farkı, son gün ve iade muhasebesi.

### PAKET 03: İlaç bitişi ve depo iade adayları
- Bağımlı: 01
- Dosyalar: `web/server/routes/hatirlatmalar.js`, `web/server/routes/depoIade.js`, `web/server/db.js`, `web/tests/aday-hiz.test.js`
- Yapılacak: 1. Son alım/net miktar/bildirim için toplu SQL. 2. İade adaylarında parti önceliğiyle toplu tedarikçi çözümü. 3. Dizin gerekiyorsa EXPLAIN teyidi.
- Ölçüt: İlaç bitişi 645,5 / 1.012,2 ms, iade adayları 378,8 / 583,5 ms → her iki uç p95 ≤350 ms, probe ≤100 ms. 20 HTTP ve plan karşılaştırması.
- Kabul testleri: web/tests/aday-hiz.test.js şube, ileti izni, parti ve iade çıktısı.
- Riskler: Yanlış kişi veya depo eşleşmesi; miktar ve iade eşitliği gerekir.

### PAKET 04: Katalog dosyası ve tam liste sözleşmesi
- Durum: Tamamlandı. Parametresiz `/api/ilaclar` ve `?tumu=1` geçiş boyunca 10.205,0 KiB'lik tam listeyi döndürür. `Deprecation`, `Link` ve `X-Katalog-Gecis` başlıkları istemciyi sayfalı uca yönlendirir. Sentetik dosya fikstüründe yapılan 20'şer tekrarda (ortanca / p95) tam liste 501,9 / 568,2 ms → 1.505,7 / 1.701,5 ms, eşzamanlı yoklaması 376,6 / 426,2 ms → 48,9 / 59,1 ms oldu. Etkileşimli ilk sayfa (`/api/ilaclar/ara?limit=100&offset=0`) 51,0 KiB kaldı ve 7,5 / 11,1 ms → 8,9 / 11,6 ms ölçüldü. CSV 562,6 / 605,6 ms → 1.197,3 / 1.324,2 ms, eşzamanlı yoklaması 507,8 / 550,3 ms → 5,5 / 13,2 ms oldu. Başlık ve 20.016 ürün satırı referans CSV ile bire bir karşılaştırıldı.
- Bağımlı: 01
- Dosyalar: `web/server/routes/ilaclar.js`, `web/server/agirIs.js`, `web/server/export.js`, `web/public/js/urunSecici.js`, `web/tests/hiz-butcesi.test.js`
- Yapılacak: 1. UI tüketicilerinin mevcut sayfalı yolu kullandığını doğrula. 2. CSV'yi işçide parça parça üret. 3. Tam yanıt isteyen istemcileri geçiş sözleşmesine al.
- Ölçüt: Tam liste 9.727,1 / 9.727,1 KiB, CSV 1.237,4 / 3.167,8 ms → ilk etkileşimli sayfa ≤100 KiB, CSV ≤4 sn ve probe p95 ≤100 ms. Tam CSV satır kıyası ile doğrula.
- Kabul testleri: web/e2e/liste-sayfalama.spec.js ilk/son sayfa; web/tests/hiz-butcesi.test.js CSV bütünlük, sıra ve rol.
- Riskler: Eski entegrasyonlar, sıralama, kesilmiş aktarım.

### PAKET 05: Fatura kıyasının özet ve ayrıntısı
- Bağımlı: 01
- Dosyalar: `web/server/routes/faturalar.js`, `web/server/agirIs.js`, `web/public/js/views/faturalar.js`, `web/tests/fatura-kiyas-hiz.test.js`
- Yapılacak: 1. Fatura paketleriyle birlikte 11–15, 23, 25 ve 29. 2. Dar ilk sayfa, ayrıntı filtreleri ve tam işçi çıktısı. 3. Eski kıyas toplamını doğrula.
- Ölçüt: Depo kıyası 1.288,3 / 1.688,3 ms ve 9.431,1 / 9.431,1 KiB, XLSX 2.146,7 / 2.944,3 ms → ilk sayfa ≤500 ms ve ≤150 KiB, XLSX ≤5 sn ve probe ≤100 ms. 20 tekrar.
- Kabul testleri: web/tests/fatura-kiyas-hiz.test.js tutar, tarih aralığı ve yetki; web/e2e/depo-ekstre.spec.js kıyas ve indirme.
- Riskler: İade işaretleri, aynı tarihli son maliyet ve kuruş farkı.

### PAKET 06: Açılış manifesti ve stok eşitleme
- Paket uygulandı. Paket üretiminde kopyalanan JS/CSS dosyalarının damgaları kurulumun iki saniyelik çözünürlüğüne hizalanır ve içerik özeti hesaplanır. Sunucu dosya listesini, boyutları ve damgaları tam eşleşme ile doğrular. Eksik, bozuk veya uyuşmayan manifestte canlı özeti hesaplar. Boyutu ve damgası birebir korunan içerik değişiklikleri için bu denetimin kapsamı dosya üst verileriyle sınırlıdır. [Inno Setup zaman damgası ayarı](https://jrsoftware.org/inno-setup/documentation/topic_setup_timestamprounding.htm)
- Uyumluluk eşitlemesi yalnız fark bulunan ürün/şubelerde yazar. Eksik miktara açılış partisi ekler, fazlayı FEFO ile düşer ve hata halinde tüm eşitlemeyi geri alır. Asistan rotası ilk oturumlu istekte yüklenir. Fatura rotası açılışta yüklenir. İlk dışa aktarım sırasında modül yüklemesinin kasa yoklamasıyla çakışması 500 ms sınırını aşmıştı.
- Bağımlı: 01
- Dosyalar: `web/server/statik.js`, `web/server/app.js`, `web/server/partiler.js`, `kurulum/sihirbaz/paket-hazirla.ps1`, `web/tests/hiz-acilis.test.js`
- Yapılacak: 1. Statik özeti paket üretiminde hesapla. 2. Etkilenen parti satırını kaydet. 3. Uyumluluk eşitlemesini fark bulunan ürün/şubede test et.
- Ölçüt: Büyük DB 31.700,6 / 64.867,9 ms, statik 450,7 / 2.542 ms, parti 59,3 / 116,8 ms → büyük DB ≤2,5 sn, statik ≤75 ms ve parti ≤100 ms. Aynı fiziksel makinede 20 süreç.
- Kabul testleri: web/tests/hiz-acilis.test.js 20 boş/büyük açılış, eski veride FEFO ve sürüm başlıkları.
- Riskler: Yarım güncelleme ve eski stok farkı; sağlık öncesi tutarlılık.

Paket 01 disk fikstürüyle aynı Windows/QEMU makinesinde değişiklik öncesi ve sonrası 20'şer boş ve büyük süreç çalıştırıldı. Süreler ortanca / p95 olarak milisaniye cinsindendir.

| İş | Önce | Sonra | Hedef p95 |
| --- | ---: | ---: | ---: |
| Boş DB, yeni süreç → sağlık 200 | 2.752,6 / 4.308,6 | 2.665,8 / 3.101,5 | 1.500 |
| Büyük DB, yeni süreç → sağlık 200 | 3.834,2 / 4.187,9 | 2.853,2 / 4.014,0 | 2.500 |
| Büyük DB, statik özet ve HTML | 79,4 / 119,1 | 15,0 / 21,3 | 75 |
| Büyük DB, parti eşitleme | 1.019,8 / 1.101,9 | 49,8 / 65,4 | 100 |

Statik hazırlık ve parti eşitleme hedefleri VM'de sağlandı. Uçtan uca açılış p95'i büyük DB'de 2,5 saniye, boş DB'de 1,5 saniye hedeflerini aştı. Fiziksel Windows cihazında kurulum sonrası ölçüm ve mutlak sürüm kapısı doğrulaması bekliyor.

### PAKET 07: KPI ve destek kartları
- Durum: Uygulandı (mutlak p95 <1,5 sn hedefi tek başına bu paketle aşılamadı). `gosterge.js` ve `anasayfa.js` (klasik görünüm) ilk KPI'yı yalnızca `/api/satislar/panel-ozet` ve `/api/ilaclar/ozet` yanıtlarıyla çizer; hedef, son satışlar, görevler, reçete, emanet, fatura, stok özeti, nöbet, sistem durumu ve SGK kartları bağımsız dolar. Rota değişimi veya yeniden çizimde eski yanıtlar yoksayılır, eşzamanlı `sistemDurumu` çağrıları tekilleştirilir, `kurulumKarti` ilk çizim sonrasına ertelenir. Fatura kartı filtre ve rol yetkisi (yalnızca yönetici/eczacı) korunur. Büyük dosya fikstüründe 20 temiz bağlam, 4× CPU ve 1366×768 cam görünümde giriş→KPI (ortanca / p95): gecikmesiz 2.964,1 / 3.250,2 ms → 2.045,9 / 2.913,2 ms; 1.500 ms kontrollü destek kartı gecikmesiyle 4.482,0 / 4.779,3 ms → 2.238,0 / 2.517,4 ms. Kalan süre ağırlıklı olarak `index.html` betik yükü (Paket 09) ve kabuk başlangıç isteklerinden gelir.
- Bağımlı: 01
- Dosyalar: `web/public/js/views/gosterge.js`, `web/public/js/views/anasayfa.js`, `web/e2e/hiz-butcesi.spec.js`
- Yapılacak: 1. Satış/ilaç özetleriyle ilk KPI. 2. Diğer kartlar bağımsız çizilir. 3. Fatura paketleriyle birlikte fatura kartı filtre ve yetkisi.
- Ölçüt: Cam giriş→KPI 4.644 / 6.991,2 ms → p95 <1,5 sn. 20 temiz bağlamda 4× CPU ve kontrollü kart gecikmesi.
- Kabul testleri: web/e2e/hiz-butcesi.spec.js geciken kart ve ilk KPI; web/e2e/fatura-ana-sayfa.spec.js mevcut rozetler.
- Riskler: Yerleşim kayması, yeni rotaya geçildiğinde eski yanıt.

### PAKET 08: POS ve hafif kip
- Paket uygulandı, 20.000 ürünlü arama ve giriş hedefleri açık. Enter ve başarılı sepet mutasyonu tarayıcıda işaretlenir. Standart sayısal barkod tam eşleşmezse metin sonuçları gösterilir. Bu sonuçlar elle seçilebilir. Arama ilk 100 satırla sınırlı kalır, toplam sayımı atlanır, eski sonuçlar yok sayılır ve Enter aynı güncel isteği paylaşır. Karekodlar kasada okutma sırasıyla işlenir. Geciken parti yanıtı başka sayfada onay penceresi açmaz. Hafif kipte pencere ve çubuk kontrollerindeki geçişler azaltılır.
- Bağımlı: 01
- Dosyalar: `web/public/js/views/satis.js`, `web/public/css/gosterge.css`, `web/public/css/cam.css`, `web/e2e/hiz-butcesi.spec.js`
- Yapılacak: 1. Enter ve gerçek sepet mutasyonunu işaretle. 2. Son arama isteğine öncelik ver. 3. Hafif kipte ölçümle pahalı bulunan modal ve çubuk efektini azalt.
- Ölçüt: Barkod 181,7 / 354 ms, son tuştan listeye 424,8 / 515,4 ms, cam girişte en uzun görev 174,5 / 370 ms → barkod ≤100 ms, arama ≤300 ms, long task ≤100 ms. 20 ardışık gerçek sepet mutasyonu.
- Kabul testleri: web/e2e/hiz-butcesi.spec.js 20 farklı barkod; web/e2e/gorunum.spec.js klavye, kontrast, kip tercihi.
- Riskler: Yanlış ürün, karekod akışı ve odak kaybı.

İlk uygulama ölçümünde aynı Windows ortamında yerel Chrome 158, 1366×768 ve 4× CPU kısıtlaması kullanıldı. POS ölçümleri 20.000 sentetik ürünlü dosya veritabanında, giriş ölçümleri varsayılan test veritabanında 20 temiz oturumla yapıldı. POS süreleri klavye/input olayından doğru DOM değişikliğine kadar ölçüldü. Giriş örneği giriş formu yüklenmesinden ilk KPI ve iki animasyon karesine kadar gözlenen en uzun ana iş parçacığı görevini içerir. Değerler ortanca / p95 olarak milisaniye cinsindendir.

| Ölçüm (20 tekrar) | Önce | Sonra | Hedef p95 |
| --- | ---: | ---: | ---: |
| Barkod Enter → doğru yeni sepet satırı | 60,8 / 77,6 | 39,5 / 49,7 | 100 |
| Son input → doğru arama sonucu | 463,6 / 828,7 | 187,7 / 359,4 | 300 |
| Cam giriş → en uzun görev | 460 / 683 | 465 / 575 | 100 |
| Hafif kipte giriş → en uzun görev | 494 / 627 | 495 / 566 | 100 |

Barkod bütçesi sağlandı. 20.000 ürünlü aramada ve girişte p95 bütçesi aşıldı. 500 ürünlü Playwright regresyonu 20 barkod ve 20 arama için süre bütçesini denetler. Büyük fikstür ve 20 temiz giriş tekrarı `ECZAM_POS_OLCUM=1` ile çalıştırılır. Pencere ve çubuk geçişleri klavye ve kip kalıcılığıyla birlikte doğrulanır. Fiziksel okuyucu ve GPU kompozisyon maliyeti ölçülmedi.

Bağımsız denetimde paket öncesi commit ile düzeltilmiş çalışma ağacı aynı Chrome 158, 1366×768 ve 4× CPU kısıtlamasıyla karşılaştırıldı. Her satır 20 tekrarın ortanca / p95 değerini milisaniye cinsinden gösterir. Aynı makinede diğer doğrulama koşuları da çalışıyordu.

| Ölçüm | Önce | Sonra | Hedef p95 |
| --- | ---: | ---: | ---: |
| Barkod Enter → doğru yeni sepet satırı | 64,1 / 218,2 | 31,35 / 54,2 | 100 |
| Son input → doğru arama sonucu | 497 / 819,2 | 267,05 / 461,3 | 300 |
| Cam giriş → en uzun görev | 730 / 1.041 | 648 / 976 | 100 |
| Hafif kipte giriş → en uzun görev | 639 / 819 | 549 / 754 | 100 |

### PAKET 09: Statik kabuk ve çevrimdışı bütçe
- Durum: Tamamlandı. Masaüstü ilk ekranında kritik olmayan 3 betik (`fatura-ocr.js`, `belgeler.js`, `asistanPenceresi.js`) ve mobilde kamera/OCR (`vendor/zxing.min.js`, `/js/fatura-ocr.js`) ilk kullanımda sürümlü yüklenen `tembel-yukle.js` katmanına ayrıldı (`index.html` 30 → 28 kritik betik); çevrimdışı durumda henüz indirilmemiş modüller için anlaşılır hata mesajı ve çevrimiçi ilk kullanım sonrası SW önbellekleme sözleşmesi eklendi. İlk ekranda başlık fontu `kabuk-font.css` ile yalnız `Manrope` (latin + latin-ext, 39,1 KiB, Türkçe glifler tam) kullanacak biçimde daraltıldı. `statik.js` mobil JS/CSS ve `sw.js` dosyalarını içerik özetine dahil eder, `/mobil/` HTML bağlantılarını `?v=<surum>` ile `immutable` sunar ve `/mobil/sw.js` içindeki `SURUM` değerini `eczanem-mobil-<surum>` olarak statik sürümle eşleştirir.
- Bağımlı: 01
- Dosyalar: `web/server/statik.js`, `web/public/index.html`, `web/public/mobil/index.html`, `web/public/mobil/sw.js`, `web/tests/statik.test.js`
- Yapılacak: 1. Font/görsel/kritik JS boyutu. 2. Kamera/OCR'ı tembel yükleme ve offline sözleşmesiyle ayır. 3. SW ve statik sürümü güncelleme testinde eşleştir. Fatura paketleriyle birlikte 20–22.
- Ölçüt: Masaüstü 30 betik, font envanteri 144,1 KiB ve telefon SW 22 kayıt → ≤28 kritik betik, ilk ekranda font ≤100 KiB, kabuk ağdan ≤500 KiB. 20 temiz bağlam, başlık ve Cache Storage.
- Kabul testleri: web/tests/statik.test.js codec ve cache; web/e2e/mobil.spec.js offline ve ilk tarama.
- Riskler: Eski SW ve yeni uygulama karışımı, font glifleri.

Aynı Windows ortamında yerel Chrome ile 20'şer temiz tarayıcı bağlamında (masaüstü 1366×768 ve mobil 390×844) değişiklik öncesi ve sonrası ölçüldü. Değerler ortanca / p95 biçimindedir.

| Ölçüm (20 temiz bağlam) | Önce | Sonra | Hedef |
| --- | ---: | ---: | ---: |
| Masaüstü `index.html` kritik betik adedi | 30 | 28 | ≤28 |
| Masaüstü ilk ekranda font (ağdan) | 146,8 / 146,8 KiB | 40,4 / 40,4 KiB | ≤100 KiB |
| Masaüstü kabuk ağdan | 357,2 / 357,2 KiB | 249,3 / 249,3 KiB | ≤500 KiB |
| Masaüstü hazır süresi | 591,0 / 793,3 ms | 640,1 / 1.586,6 ms | — |
| Mobil ilk ekranda font (ağdan) | 40,4 / 146,8 KiB | 40,4 / 40,4 KiB | ≤100 KiB |
| Mobil kabuk ağdan | 236,8 / 343,2 KiB | 141,8 / 141,8 KiB | ≤500 KiB |
| Mobil SW Cache Storage kayıt | 22,0 / 22,0 | 19,0 / 19,0 | — |
| Mobil SW Cache Storage boyut | 831,6 / 831,6 KiB | 372,4 / 372,4 KiB | ≤500 KiB |
| Mobil hazır süresi | 396,8 / 726,6 ms | 361,0 / 972,6 ms | — |

### PAKET 10: Telefon boşta yoklaması
- Durum: Uygulandı (tarayıcıda ölçüldü; gerçek telefonda pil/uyanma ölçülmedi). `mobil.js` içindeki `gorunurYoklama` görünmeyen sekmede zamanlayıcı kurmaz, görünür olunca bekleme sıfırlanır ve tek tazeleme hemen yapılır. Fatura listesi (4 sn), eşleşme beklemesi (2 sn) ve bekleyen kayıt yoklaması (60 sn; ulaşılamazsa 5 dk'ya kadar uzar) bunu kullanır; fatura aralığı 4 sn'den 10 dk sonra dakikada 1'e uzar. Rozet çağrısı tek yolda toplandı: ekran değişiminde en çok 15 sn'de bir ve sürerken ikinci istek açılmaz; Bildirim ekranı aynı sayacı kullanır. Oturum sonu, sekme görünür olunca giden ilk istekteki 401 ile algılanır (oturum süresine dokunulmadı). Ölçüm (iPhone 13 görünümü, sahte saat, 10 dk, tek koşu): gizli sekmede fatura bekleyen ekran 149 → 0 istek, gizli eşleşme beklemesi 5 dk'da 121 → 0, görünür bekleyen fatura 14,9 → 2,2 istek/dk, görünür boşta 0 → 0, 20 hızlı ekran değişiminde rozet isteği 20 → 1. Bütçe: `web/e2e/mobil.spec.js` (boşta yoklama testleri), `web/tests/mobil-yoklama.test.js`.
- Bağımlı: 01
- Dosyalar: `web/public/mobil/mobil.js`, `web/public/mobil/mobil-islemler.js`, `web/public/mobil/mobil.css`, `web/e2e/mobil.spec.js`
- Yapılacak: 1. Rozet çağrısını birleştir. 2. Görünmeyen sekmede artan bekleme ve durdurma. 3. Fatura paketleriyle birlikte 22, 27 ve 29.
- Ölçüt: Kodda 4/60/2 sn koşullu yoklamalar → gizli fatura yoklama 0, boşta ≤1 istek/dk, cihazda ≥%20 pil/uyanma farkı.
- Kabul testleri: web/e2e/mobil.spec.js fake clock, görünürlük, yeniden bağlanma ve kuyruk yinelenmesi.
- Riskler: Bekleyen işin geç görünmesi; görünürken tek tazeleme.

### PAKET 11: WAL ve bellek bütçeleri
- Durum: Kısmen tamamlandı. WAL hedefleri tuttu, **RSS <250 MiB hedefi tutmadı**. `db.js` açılışta yalnız `journal_size_limit = 16 MiB` kurar. Bakım zamanlayıcıyla ve yalnız ana iş parçacığında çalışır:
  - WAL 16 MiB'ı aşınca önce PASSIVE denetim noktası yapılır. Uzun okuyucu yoksa `busy_timeout = 0` ile TRUNCATE yapılır, böylece olay döngüsü beklemez.
  - Her 6 saatte bir `analysis_limit = 400` ile seçici `PRAGMA optimize` çalışır.
  - Boş sayfa oranı ≥%20 ve en az 2048 boş sayfa varsa, yalnız yerel 03–04 saatleri arasında ve yeterli boş disk varsa ayrı işçi bağlantısında VACUUM yapılır.
  - Veri taşımada kullanıcı başına en çok 3 analiz tokenı tutulur. Bir token en çok 256 MiB, toplam 512 MiB yaklaşık bellek tutabilir; aşan yükleme 413 alır, toplam aşımında en eski analiz bırakılır.
  - Stok analizi özet önbelleği isabet/ıska/tahliye sayar, JSON baytını ölçer ve 256 KiB bütçe uygular.
  - Kesinti testleri: yazma ve VACUUM sırasında süreç zorla öldürüldü; onaylanan işlemler kaybolmadı, `integrity_check` ok. `synchronous = NORMAL` korundu: süreç çökmesinde veri kaybı yok, elektrik kesintisinde son işlemler kaybolabilir.
- Ölçüm (sentetik dosya fikstürü, ~2 sn'de bir okuma ve her 5 okumada satış; 15 dk; ortanca / p95; kullanım için 10 sn aralıklı 81–83 örnek, bitiş için 100 ms aralıklı 20 örnek):

| Ölçüm | Önce | Sonra | Hedef |
| --- | ---: | ---: | ---: |
| Kullanım RSS | 408,3 / 507,4 MiB | 422,0 / 501,0 MiB | <250 MiB |
| 15 dk sonu RSS | 344,2 / 350,0 MiB | 448,9 / 448,9 MiB | <250 MiB |
| 15 dk sonu heapUsed | 83,9 / 84,0 MiB | 62,5 / 62,5 MiB | ≤100 MiB |
| WAL (kullanım / en çok) | 4,4 / 4,4 MiB | 4,4 / 4,4 MiB | ≤16 / ≤64 MiB |
| Uzun okuyucu altında WAL (test) | — | ~24 MiB, okuyucu bitince ≤16 MiB | ≤64 / ≤16 MiB |
| `PRAGMA optimize` (20 tekrar A/B): ilaç bitişi / uyarılar | 5,2 / 6,6 ms; 431,0 / 606,6 ms | 5,1 / 7,5 ms; 429,2 / 1.005,1 ms | anlamlı fark yok |

- Windows'ta RSS çalışma kümesidir ve makine belleği dar olduğunda kırpılır; aynı kodla bitiş RSS 344–449 MiB arasında oynadı. Kod değişiklikleri RSS'yi değiştirmiyor. RSS'yi belirleyen etkenler V8 yaşlı nesil büyümesi ve iş başına açılan `agirIs` işçileri (Paket 12).
- **Node bayrağı uygulanmadı.** 5 dk koşularda bitiş RSS değerleri: bayraksız 383,7, `--max-old-space-size=384` ile 300,6, `256` ile 240,8, `192` ile 272,8, `128` ile 216,4 MiB. Ancak `256` ile tam yedek dışa aktarımı (bayraksız 112 MiB) 500 döndü, 30 MiB CSV veri taşıma analizinde de sunucu "JavaScript heap out of memory" ile çöktü. Bayrak yedeği ve veri taşımayı bozacağı için başlatıcıya eklenmedi.
- **Ayrı iş:** `veriOkuyucu` büyük CSV/XLSX dosyasını ana iş parçacığında ayrıştırıyor. Bayraksız sunucu 100 MiB CSV analizinde ~1,8 GB'a çıktı. Ayrıştırma işçiye taşınmalı ya da akışla yapılmalı; ardından yedek dışa aktarımı akışa alınırsa `--max-old-space-size=256` yeniden denenebilir.
- 15 dk yük testi `ECZAM_HIZ_BELLEK_DK=15` ile çalışır. WAL için kesin bütçe uygular. RSS ve heap için yalnız gerileme sınırı uygular: 600 / 200 MiB; `ECZAM_RSS_BUTCE` / `ECZAM_HEAP_BUTCE` ile sıkılaştırılabilir. Fatura 29–30 bakım doğrulaması o paketler gelince yapılacak.
- Risk: Büyük veritabanında gece VACUUM'u 5 sn'yi aşarsa eşzamanlı yazma "database is locked" alabilir.
- Bağımlı: 01
- Dosyalar: `web/server/db.js`, `web/server/routes/stokAnalizi.js`, `web/server/routes/veriTasima.js`, `web/server/oturumDeposu.js`, `web/tests/db-wal.test.js`, `web/tests/hiz-bellek.test.js`
- Yapılacak: 1. PRAGMA optimize ve seçici plan. 2. Aktarım token sahip/bayt sınırları. 3. Cache isabeti ve boyut ölçümü. 4. Freelist eşikli bakım. Fatura paketleriyle birlikte 29–30 bakım doğrulaması.
- Ölçüt: 15 dk RSS 296,2 / 296,2 MiB, kullanım sonu WAL 4 MiB → RSS <250 MiB ve WAL tipik ≤16 MiB, yoğun ≤64 MiB. 15 dk iş yükü ve checkpoint stresi.
- Kabul testleri: web/tests/db-wal.test.js uzun okuyucu/boş alan; web/tests/hiz-bellek.test.js token, oturum ve 15 dk yük.
- Riskler: Gereksiz tahliye, WAL pinleme ve daha fazla yeniden hesap.

### PAKET 12: Kalıcı okuma işçisi pilotu
- Durum: Uygulandı (pilot). `agirIsci.js` tam işçisi (db.js + rotalar) artık iş başına açılıp kapanmak yerine havuzda kalır: varsayılan **kalıcı 1** (`ECZAM_AGIR_ISCI_KIP=is` eski iş başına yol, `2` iki sıcak işçi). Boştaki işçi 2 dk sonra kapanır. Her iş kendi salt okunur bağlantısını ve okuma işlemini açar, iş bitince ikisini de kapatır; boştaki işçi anlık görüntü tutmaz ve sonraki iş son commit'i görür. Kuyruk en çok 32 iş (aşınca 503), tek sonuç en çok 256 MiB. İptal, zaman aşımı ve çökmede işçi sonlandırılır ve havuza dönmez; iş hatasında (ör. bayt sınırı) işçi havuzda kalır. Sunucu kapanırken (`index.js`) sıradaki ve çalışan işler reddedilir, işçiler sonlandırılır, sonra WAL sıfırlanır. Aylık yönetici PDF'i (veri + PDF) işçide tek anlık görüntüden üretilir. Stok analizi (Paket 14 notu) sayfa, sekme, arama, sıralama ve Excel için aynı analizi işçide en çok 60 sn yeniden kullanır; anahtar şube, dönem, yerel gün ve **veri nesli**dir (`total_changes` + `PRAGMA data_version` + bağlantı + dosya). Her yazı, başka bağlantının commit'i de dahil, nesli değiştirir; açık işlemde ve bellek veritabanında önbellek kullanılmaz. Stok analizi isteği istemci vazgeçince iptal edilir.

Ölçüm: Paket 01 disk fikstürü (20.016 ürün, 180.000 kalem), ayrı sunucu süreci, her örnekten önce kota sıfırlama, 15 ms aralıklı `auth/me` yoklaması. Üç işçi modeli ve önceki kod aynı oturumda dönüşümlü iki tur ölçüldü (her tur 20 tekrar, ortanca / p95 ms). Makine başka paketlerin işleriyle yüklüydü; turlar arası fark yükten gelir. "Yazmadan sonra" her örnekten önce bir ayar yazısıyla önbelleğin geçersiz olduğu ilk sayfadır.

| Ölçüm (tur 1 · tur 2) | Önce (ana iş parçacığı / iş başına işçi) | İş başına (`is`) | Kalıcı 1 (varsayılan) | Kalıcı 2 |
| --- | ---: | ---: | ---: | ---: |
| Aylık PDF HTTP | 421,0 / 600,6 · 500,9 / 627,2 | 2.713,1 / 3.251,8 · 2.124,6 / 2.428,8 | 507,3 / 694,9 · 383,3 / 499,8 | 542,1 / 835,6 · 363,8 / 488,5 |
| Aylık PDF yoklama | 422,2 / 606,5 · 503,7 / 629,6 | 6,7 / 11,7 · 10,0 / 18,5 | 4,4 / 13,7 · 4,0 / 10,0 | 6,1 / 24,9 · 5,3 / 13,1 |
| Stok analizi, yazmadan sonra ilk sayfa | 1.769,0 / 1.978,6 · 1.932,2 / 2.256,2 | 2.005,4 / 2.457,5 · 1.606,7 / 1.693,8 | 1.089,6 / 1.375,5 · 848,9 / 1.062,5 | 1.031,2 / 1.258,0 · 866,2 / 1.234,8 |
| Stok analizi, sonraki sayfa | 1.645,2 / 2.030,7 · 1.915,5 / 2.301,5 | 2.063,0 / 2.296,4 · 1.604,7 / 1.751,6 | 19,7 / 58,6 · 16,2 / 27,6 | 26,7 / 85,4 · 18,2 / 28,6 |
| RSS en çok / son (MiB) | 504,0 / 375,4 · 446,2 / 347,4 | 457,1 / 427,4 · 380,8 / 376,9 | 504,1 / 495,3 · 495,0 / 449,9 | 517,4 / 484,0 · 491,7 / 484,7 |

Sonuç: Kasa yoklaması PDF sırasında 422–504 / 607–630 ms'den 4–5 / 10–14 ms'ye indi (hedef ≤100 ms sağlandı). Aylık PDF HTTP süresi kalıcı işçide ana iş parçacığıyla aynı düzeyde kaldı (507 / 695 ve 383 / 500 ms); ≤500 ms p95 hedefi yalnızca sakin turda sağlandı. İş başına işçi PDF'te db.js ve rota yüklemesi yüzünden 2,1–2,7 sn sürdüğü için seçilmedi. Kalıcı 2, kalıcı 1'e göre ölçülebilir kazanç vermedi, sürekli RSS'yi artırdı; varsayılan kalıcı 1. Stok analizinin ilk sayfası %38–56 kısaldı, sonraki sayfa/sekme/sıralama 16–20 ms'ye indi. Sunucu tarafında 750 ms hedefi ve tarayıcıda (4× CPU) ilk ziyaret ≤1,5 sn **sağlanmadı**: kalan süre analiz sorguları ve hesabıdır (stokAnalizi.js, ~800 ms). RSS <250 MiB **sağlanmadı**: büyük fikstürde önceki kod da 446–504 MiB'e çıkıyor; sıcak işçi ve önbellek bitişte RSS'yi 70–100 MiB yüksek tutar, boştaki işçi 2 dk sonra kapanınca düşer. Fiziksel 4 GB/HDD cihazda ve tarayıcıda ölçülmedi. `web/tests/agir-is.test.js` 20 tekrarlı bütçe (PR: PDF 1.500, yoklama 100 × taban ölçeği, ilk sayfa 3.000, sonraki sayfa 500 ms, RSS 640 MiB; `ECZAM_HIZ_MUTLAK=1` ile 500 / 100 / 750 / 150 ms ve 250 MiB), bayat önbellek (HTTP satış, başka bağlantının stok yazısı, mal kabul), işlem içi okuma, bağlantı yeniden açma ve WAL, çökme, iptal, kuyruk ve bayt sınırı, üç işçi modeli ve kapanış testlerini içerir. Fatura paketleriyle birlikte 29 dışa aktarım kuyruğu bu pakette yapılmadı.
- Bağımlı: 01
- Dosyalar: `web/server/agirIs.js`, `web/server/agirIsci.js`, `web/server/routes/aylikRapor.js`, `web/tests/agir-is.test.js`
- Yapılacak: 1. İş başına, kalıcı 1 ve kalıcı 2 işçi A/B. 2. Kuyruk/bayt sınırı, iptal ve snapshot kapat. 3. Aylık PDF pilotu. Fatura paketleriyle birlikte 29 dışa aktarım kuyruğu.
- Ölçüt: Aylık PDF 429,5 / 599,9 ms, probe 431,6 / 600,6 ms → PDF ≤500 ms, probe ≤100 ms, RSS <250 MiB. Üç işçi modeli 20 tekrar.
- Kabul testleri: web/tests/agir-is.test.js iptal, çökme, sıra, işlem içi okuma ve bağlantı yeniden açma.
- Riskler: Kalıcı RSS, uzun snapshot, büyük yapı kopyalama.

### PAKET 13: Veri taşıma ve yazıcı kilidi
- Durum: Uygulandı (kabul ve eşzamanlı satış hedefi tuttu; uçtan uca tamamlama ≤3 sn hedefi büyük dosyada tutmadı). Arka plan aktarımında (`POST /api/veri-tasima/aktarim`, dosya veritabanı) zorunlu yedek istek yolundan aktarım işçisine taşındı. İstek yalnız çift kayıt denetimini ve `veri_aktarimlari` kaydını bekler, 202 hemen döner. İşçi önce `yedek.aktarimOncesiYedekAl()` ile tek okuma görüntüsünden JSON yedeği yazar, yedek adını aktarım kaydına işler, ancak ondan sonra tabloları kendi `BEGIN IMMEDIATE` işlemlerinde yazar. Yedek alınamazsa hiçbir satır yazılmaz; durum `kesildi`, `kod: yedek_alinamadi` ve neden her tablo sonucunda görünür. Durum yanıtı `asama` (`yedek` / `aktarim` / `bitti`) ve `sureler.yedek_ms` / `sureler.aktarim_ms` ile yedek ve yazma süresini ayrı verir. İşçi ana sürecin ortamını devralır (yedek/belge klasörü, yedek şifresi); şemayı yalnız kendi belleğinde kurar. Eşzamanlı `POST /aktar` ve bellek veritabanı yolu değişmedi. Haftalık yedek doğrulaması da artık işçide çalışır; eski yolda ilk aktarımda kasayı 22 sn bekletti. Tek yazıcı kuyruğu pilotu yapılmadı: 500 satırda satış p95'i 150 ms altında kaldı. Bir tablonun yazma işlemi sürerken gelen satış o işlemin sonunu bekler (500 satırda en uzun 775 ms). Çok büyük tablolarda bu bekleme uzar; tabloyu küçük işlemlere bölmek "tablo ya hep ya hiç" sözleşmesini bozacağı için eczacı kararına bırakıldı. Kalan tamamlama süresinin %80'i 37 MiB dosyanın JSON yedeği; hedef için yedek biçimi veya yedeğin artımlı alınması ayrı karar ister.
- Bağımlı: 01
- Dosyalar: `web/server/routes/veriTasima.js`, `web/server/veriTasimaIsci.js`, `web/tests/hiz-yazmalar.test.js`, `web/tests/yuk-eszamanli-satis.test.js`
- Yapılacak: 1. Yedek ve commit zamanını ayır. 2. İçe aktarım sürerken satış etkisini ölç. 3. Kanıt varsa tek yazıcı kuyruğu pilotu.
- Ölçüt: 500 satır kabul 4.386,7 / 5.481,4 ms, tamamlama 5.885,2 / 7.069,7 → p95 kabul ≤500 ms, tamamlama ≤3 sn ve eşzamanlı satış ≤150 ms. 20 yeni paket ve satır başına sonuç denetimi.
- Kabul testleri: web/tests/hiz-yazmalar.test.js kesinti/geri alma; web/tests/yuk-eszamanli-satis.test.js iki kasa.
- Riskler: Çift kayıt, işlem atomikliği ve kuyruğun kapanırken boşalması.

20.016 ürünlük disk fikstürü (37 MiB), ayrı sunucu süreci, her tekrarda yeni 500 satırlık paket ve aynı anda iki kasa (250 ms aralıkla satış). Aynı test sürümüyle önce ve sonra ölçüldü; değerler ortanca / p95. Makine ölçüm sırasında %80–100 CPU yükündeydi.

| Ölçüm (20 paket) | Önce | Sonra | Hedef |
| --- | ---: | ---: | ---: |
| Aktarım kabulü (202) | 4.251,1 / 5.167,4 ms | 13,7 / 75,4 ms | ≤500 ms |
| Aktarım tamamlanması | 5.361,8 / 6.561,9 ms | 4.966,7 / 5.658,8 ms | ≤3 sn |
| İşçide yedek | ölçülmedi (istekte) | 3.997,0 / 4.617,0 ms | — |
| İşçide yazma (500 satır) | ölçülmedi | 448,0 / 512,0 ms | ≤3 sn |
| Aktarım sürerken satış | 20,2 / 4.352,9 ms (n=163, en uzun 22.471,6) | 6,8 / 71,6 ms (n=859, en uzun 774,7) | ≤150 ms |

Her paketin her satırı ad, alış/satış fiyatı ve stokla bire bir denetlendi; kasa stoğu satılan adet kadar azaldı, `integrity_check` ok. Bütçe testi `web/tests/hiz-yazmalar.test.js` (PR sınırı kabul 1,5 sn, tamamlama 15 sn, yazma 3 sn, satış 600 ms × yük ölçeği; `ECZAM_HIZ_MUTLAK=1` ile Bölüm 5 hedefleri). Aynı dosyada yazmadan önce yedek sırası, yedek hatası ve işlem ortasında süreç öldürme (yarım kayıt yok, yeniden açılışta tekrar aktarım ve geri alma) sınanır; `web/tests/yuk-eszamanli-satis.test.js` iki kasa ile aktarımı birlikte koşar.

### PAKET 14: Ürün araması ve uzun liste pilotu
- Durum: Uygulandı. Arama ve DOM hedefleri sağlandı. Stok analizi ilk ziyaret hedefi (≤1,5 sn) sağlanamadı: süre sunucudaki analiz hesabına bağlı (aynı fikstürde HTTP 1.740 / 2.280 ms), bu paketin dosyalarında değil.
- Arama: Gömülü SQLite'ta FTS5 var (3.53.4, `ENABLE_FTS5`); yeni paket yok. `ilac_arama_fts` trigram dizini (`case_sensitive 1`) zaten Türkçe küçük harfli `arama_metni` üzerine kurulur, tetikleyicilerle güncel tutulur ve ilk açılışta tek işlemde doldurulur (20.016 üründe 181–195 ms, dosya +3,5 MiB). Raf eşitliği için ifade dizini `idx_ilaclar_raf_arama` eklendi; yoksa OR koşulu bütün kataloğu tarıyordu. 1–2 karakter, NUL içeren arama ve 1.000'den çok ürüne uyan geniş aramalar eski `instr()` yolunda kalır (geniş aramada ad sırasıyla ilk sayfa erken dolar, A/B'de dizin yolu 11 → 45 ms'ye çıkıyordu). Barkod tam eşleşmesi değişmedi. Eski ve yeni yolun Türkçe harf, tırnak, FTS sözdizimi ve sıralama eşitliği `web/tests/hiz-butcesi.test.js`'te denetlenir. Yedek doğrulaması şema kopyalarken FTS gölge tablolarını atlar (`web/server/yedek.js`); dizin yedeğe yazılmaz, geri yüklemede tetikleyicilerle yeniden dolar.
- Yazma maliyeti (A/B, 2.000 ürün tek işlemde): ekleme 247 → 1.090 ms, güncelleme 56 → 172 ms; silme farkı ölçüm gürültüsünde. Toplu katalog içe aktarımında ürün başına yaklaşık 0,4 ms ek yazma beklenir.
- Uzun liste: Stok analizi ürün ve SKT tablolarında 60 satırdan uzun listede yalnız görünen satırlar ±8 tampon DOM'da tutulur. `aria-rowcount`/`aria-rowindex` gerçek sırayı bildirir, odaktaki satır korunur, yazdırmada bütün satırlar çizilir. Sayfa içi tarayıcı araması (Ctrl+F) yalnız çizili satırları bulur; liste araması sunucuda çalışır.

Paket 01 disk fikstürü (20.016 ürün), aynı Windows/QEMU makinesi, 20 tekrar, ortanca / p95. Önce değerleri değişiklik öncesi ağacın ayrı kopyasıyla alındı; makinede başka paketlerin testleri de koşuyordu.

| Ölçüm | Önce | Sonra | Hedef |
| --- | ---: | ---: | ---: |
| `ara?q=Deneme&limit=30` (geniş) | 22,7 / 30,8 ms | 21,7 / 33,5 ms | 120 ms |
| `ara?q=Deneme Urun 19999&limit=30` | 37,2 / 44,5 ms | 10,6 / 11,8 ms | 120 ms |
| `ara?q=urun 1999&limit=100` | 41,3 / 46,9 ms | 11,1 / 33,7 ms | 120 ms |
| `ara?q=yokboyleurun&limit=100` (sonuçsuz) | 33,9 / 38,3 ms | 4,4 / 5,1 ms | 120 ms |
| `ara?q=8699900019999` (barkod metni) | 25,1 / 30,1 ms | 13,5 / 19,3 ms | 120 ms |
| `ara?q=19` / `q=7` (kısa, değişmeyen yol) | 21,3 / 25,9 · 16,8 / 23,0 ms | 24,0 / 35,9 · 22,8 / 40,1 ms | 120 ms |
| Seçici aramada eşzamanlı kasa yoklaması | 39,4 / 46,6 ms | 11,9 / 18,7 ms | 100 ms |
| Stok analizi ilk sayfa HTTP | 1.866,5 / 2.264,7 ms | 1.740,0 / 2.280,2 ms | 750 ms |
| Stok analizi 4× CPU ilk ziyaret (1366×768) | 4.028,3 / 5.723,1 ms | 2.568,6 / 3.565,2 ms | 1.500 ms |
| İlk sayfada bağlı öğe | 2.730 | 816 | 1.500 |
| 1.000 satır yüklüyken bağlı öğe | 21.458 | 1.158 | 1.500 |
| "Daha fazla göster" (100 → 1.000 satır, 4× CPU) | 6.129 / 11.722 ms | 2.672,5 / 4.174 ms | — |

Kalan iş: stok analizi her sayfa isteğinde bütün analizi yeni işçide baştan hesaplıyor (`web/server/routes/stokAnalizi.js` `liste`, `web/server/stokAnalizi.js`). İlk ziyaret hedefi için sonucun sayfalar arasında önbelleğe alınması veya hesabın hızlanması gerekir (Paket 11/12 alanı).
- Bağımlı: 01
- Dosyalar: `web/server/katalog.js`, `web/server/db.js`, `web/public/js/views/stokAnalizi.js`, `web/e2e/liste-sayfalama.spec.js`
- Yapılacak: 1. FTS5 desteği ve Türkçe A/B. 2. Barkod/1–2 karakter uyumluluğu. 3. DOM ölçümü gerektirirse ölçülü sanal liste pilotu.
- Ölçüt: Arama 13,6 / 17,9 ms, stok analizi 4× ilk ziyaret 5.603,6 / 8.301,6 ms → arama ≤120 ms, stok analizi ≤1,5 sn, görünümde ≤1.500 bağlı düğüm. 20 HTTP ve tarayıcı ölçümü.
- Kabul testleri: web/e2e/liste-sayfalama.spec.js seçim, klavye, filtre; web/tests/hiz-butcesi.test.js dizin.
- Riskler: Arama sıralaması, ekran okuyucu, indeks yazma/WAL maliyeti.

### PAKET 15: Gölge satış özet tablosu
- Durum: Uygulandı. `web/server/satisOzeti.js` şube/yerel gün (`satis_ozet_gun`), şube/gün/ürün (`satis_ozet_urun`) ve şube/gün/kategori (`satis_ozet_kategori`) gölge tablolarını `satislar`, `satis_kalemleri` ve `ilaclar` tetikleyicileriyle aynı işlem içinde günceller; geri alınan işlem özeti de geri alır. Ekleme, kademeli ve yabancı anahtar kapalı silme, kalem/satış düzeltmesi, kalem taşıma, tarih ve kategori değişikliği izlenir. Yalnız `YYYY-AA-GG SS:DD:ss` biçimli geçerli damgalar güne bağlanır; başka biçim gören şube ham deftere döner. Panel özeti (`/api/satislar/panel-ozet`) bayraklı tek rapordur: `ECZAM_SATIS_OZETI=0`, saat farkı değişikliği, süren doldurma veya şubede standart dışı tarih ham sorguya döndürür; iki yol bire bir aynı yanıtı verir (eşit toplamlarda kategori ve ürün kimliğiyle sabit sıra). Göç: kurulu özette açılış 0,1 / 0,2 ms; eski dosyada tablo+tetikleyici kurulumu 17–104 ms, 60.000 satışlık geçmiş açılıştan sonra 500 satışlık adımlarla arka planda dolar (adım ortanca 43 ms, en uzun 186 ms, toplam ≈7 sn). Sürüm, saat farkı ya da eksik tetikleyici açılışta yeniden kurmayı tetikler. Yedekten geri yükleme ve fikstür tetikleyicisiz yazıp aynı işlemde baştan doldurur (geri yükleme 7,2 → 9,3–9,8 sn). Yönetici: `GET /api/raporlar/satis-ozeti` (ham defterle ayrı iş parçacığında denetim) ve `POST /api/raporlar/satis-ozeti/yeniden-kur`. Fatura maliyeti kullanılmadı; `netCiro.js` değişmedi.
- Ölçüm (Paket 01 disk fikstürü, 20.016 ürün / 60.000 satış / 180.000 kalem, ayrı HTTP istemcisi, 30 tekrar, iki tur dönüşümlü, ortanca / p95 ms): panel özeti 83,3 / 104,8 ve 78,2 / 121,5 → 11,9 / 14,7 ve 11,2 / 24,8 (p95 en az %76 düşüş); eşzamanlı yoklama 78,3 / 88,0 ve 75,4 / 93,6 → 9,9 / 11,6 ve 8,8 / 12,9. 3 kalemli satış POST, aynı sunucuda tetikleyici kaldırılıp konarak 10'arlı dönüşümlü bloklar (n=100): 7,17 / 12,98 → 7,66 / 22,56 (ortanca +%6,8; p95 yük oynaklığı içinde). Tüm denetimlerde fark 0 (1e-6 tolerans). Fikstür üretimi 7,2–7,6 → 8,6–9,8 sn.
- Kalan: SQL düzeyinde satış+3 kalem ifadesi tek başına tetikleyiciyle belirgin pahalanır (mikro ölçümde ≈+60–90 µs); HTTP satışta bu %10 içinde kaldı. Fiziksel 4 GB/HDD cihazda ölçülmedi.
- Bağımlı: 02
- Dosyalar: `web/server/db.js`, `web/server/netCiro.js`, `web/server/routes/raporlar.js`, `web/tests/rapor-hiz.test.js`
- Yapılacak: 1. Şube/yerel gün/ürün gölge özet. 2. İptal, iade, geri alma ve backfill eşitliği. 3. Özellik bayraklı tek rapor. Fatura maliyeti kullanılırsa Fatura paketleriyle birlikte 12–15.
- Ölçüt: Mevcut panel özeti 342,1 / 735,9 ms → Paket 02 sonrası aynı 20 tekrarlı bazdan en az %30 p95 azalma, yazma artışı ≤%10 ve fark 0 kuruş.
- Kabul testleri: web/tests/rapor-hiz.test.js göç, ay sonu, iade, saat farkı ve bayrakla geri dönüş.
- Riskler: Sapma ve uzun backfill; ham defter referans.

### PAKET 16: Etiket ve paket kıyası
- Durum: Kod tarafı uygulandı; onedir/onefile UPX A/B ve farklı forma geçişteki Tk yerleşim süresi açık. `data.py` ad anahtarını (`tr_fold`) LRU önbellekte tutar, `search_drugs`/`find_drug` her sorguda 20.000 adı yeniden sadeleştirmez; `drugs.json` bayt olarak okunur ve normalizasyon hızlı yoldan geçer. `main.py` aynı formdaki ilaca geçişte (ve odak çıkışında aynı ilaçta) hızlı talimat düğmelerini silip yeniden kurmaz; form değişince var olan düğmeleri yeniden kullanır. Bu yeniden kurma, gizli pencerede ilaç seçimi başına tüm pencere yerleşimini baştan hesaplatıyordu (Bölüm 2.8'deki 453,7 ms önizleme p95'inin kaynağı). `eczane_etiket.spec` A/B için `ECZANE_ETIKET_UPX=0/1` kabul eder; varsayılan değişmedi. Bu makinede PyInstaller ve UPX olmadığı, Windows derlemesi yapılamadığı için A/B ölçülmedi. Hız bütçesi `tests/test_etiket_hiz.py` (20 tekrar; `ECZAM_HIZ_MUTLAK=1` ile plan hedefleri).
- Bağımlı: yok
- Dosyalar: `eczane_etiket/data.py`, `eczane_etiket/main.py`, `eczane_etiket/label_pdf.py`, `eczane_etiket.spec`, `tests/test_etiket_hiz.py`
- Yapılacak: 1. Tam bağımlılıklı Windows ile Tk/PDF bazını al. 2. Normalize arama anahtarını tekrar kullan. 3. Onedir ve onefile UPX A/B.
- Ölçüt: JSON 122,2 / 194,1 ms, gizli Tk arama 33,3 / 51 ms, önizleme 25,5 / 453,7 ms → JSON ≤120 ms, arama/önizleme uçtan uca ≤220 ms, 3 PDF ≤250 ms ve RSS ≤120 MiB. 20 farklı kayıt ve eş paket.
- Kabul testleri: tests/test_etiket_hiz.py 20 tekrar; tests/test_onizleme_gecikme.py ve tests/test_label_pdf.py çıktı eşitliği.
- Riskler: Kullanım sırası, PDF glifleri, UPX imzası ve Defender.

Paket 16 ölçümü: Windows Server 2022, Python 3.15.2, reportlab 5.1.3, gizli Tk penceresi, 20.000 sentetik kayıt (4,95 MiB `drugs.json`, girintili). Makine ölçüm sırasında başka işlerle %100 CPU yükündeydi; önce/sonra aynı betikle iki tur dönüşümlü koşuldu, tablo iki turun aralığıdır (ortanca / p95, duvar saati ms). Tk satırları çağrı + `update_idletasks`; 150 ms gecikme hariç.

| Ölçüm (20 tekrar) | Önce | Sonra | Hedef |
| --- | ---: | ---: | ---: |
| load_drug_list | 256–282 / 331–380 | 207–284 / 297–376 | ≤120 (açık) |
| search_drugs geniş | 84–94 / 129–151 | 52–68 / 96–137 | — |
| search_drugs tam ad | 63–75 / 89–127 | 23–28 / 40–58 | — |
| Tk gizli arama | 49–66 / 225–277 | 37–40 / 250–295 | +150 ≤220 |
| Tk ilaç seçimi, aynı form | 612–653 / 824–870 | 7–8 / 14–18 | +150 ≤220 |
| Tk odak çıkışı, aynı ilaç | 366–510 / 534–573 | 6–14 / 8–27 | — |
| Tk ilaç seçimi, farklı form | 680–713 / 1.568–1.651 | 640–780 / 1.145–1.603 | açık |
| Tk önizleme | 4–6 / 14 | 3–5 / 11–23 | +150 ≤220 |
| 3 etiket PDF | 17–28 / 37–98 | 14–19 / 38–78 | ≤250 |
| Çalışma kümesi MiB | 103–104 | 106–107 | ≤120 |

`load_drug_list` yükte gürültülü; aynı makinede ayrık ölçümde 360 / 508 → 185 / 218 ms. Form değişiminde yalnızca çerçeve başlığının değişmesi bile bu makinede ~220 ms CPU yerleşim maliyeti; çözümü Tk düzenini değiştirmeyi gerektirir, bu pakette yapılmadı. Önbellek ~4 MiB ek bellek getirir.

### PAKET 17: Windows hazırlık ve kurtarma
- Bağımlı: 01
- Dosyalar: `kurulum/eczam-sunucu.bat`, `kurulum/eczam-baslat.bat`, `kurulum/eczam-gizli-baslat.vbs`, `kurulum/sihirbaz/eczam.iss`, `kurulum/sihirbaz/deneme.ps1`
- Yapılacak: 1. Tek örnek ve sağlık. 2. Artan sınırlı yeniden deneme. 3. Hizmeti ayrı kurulum A/B'sinde test et.
- Ölçüt: Sabit çöküş aralığı 5 sn, kısayol açılışı ölçülmedi → sağlık/durma ≤4 sn, süreç sayısı 1.
- Kabul testleri: kurulum/sihirbaz/deneme.ps1 20 başlat/durdur, çift tıklama, port meşgul ve yükseltme.
- Riskler: Hizmet hesabı, veri ACL, yönetici izni ve güncelleme yarışı.
- Durum: Kısmen uygulandı. `eczam-sunucu.bat` kilit dosyasıyla (`web/data/sunucu.kilit`) tek örnek çalışır; çöküşte 1, 2, 4, 8, 16, 30 sn artan bekleme kullanır (sabit 5 sn kalktı), 10 hızlı çöküşten sonra bırakır, bekleme sırasında durdurma bayrağını görür. `eczam-gizli-baslat.vbs` kilitliyken ikinci süreç açmaz, `eczam-baslat.bat` ve `eczam-durdur.bat` `PORT` değişkenine uyar; durdurma en çok 4 sn bekler ve başlatıcı kilidi bırakınca döner (güncelleme dosyaları ezerken kilitli kalmaz), zorla kapatma yalnızca node.exe sürecine uygulanır. `deneme.ps1 -Hiz` geçici klasör, geçici port ve geçici veriyle 20 başlat/durdur, çift tıklama, port meşgul ve yükseltme senaryolarını çalıştırır. Aynı makinede, başka işlerin yüklediği ortamda ve aynı anda dönüşümlü 20'şer tur (ortanca / p95): başlatma→sağlık eski 3.207 / 14.998 ms, yeni 6.439 / 25.935 ms (yük dalgalanması; sakin turlarda ikisi de ≈2.6–3,2 sn, yani başlatma süresi değişmedi); durdurma 2.515 / 5.255 → 2.690 / 14.935 ms (yük). Yeni betiklerle sakin koşuda 20 tur: başlatma 2.623 / 3.953 ms, durdurma 2.396 / 3.161 ms, süreç sayısı 1 node + 1 yönetici. Çift tıklama (2 gizli başlatıcı + 2 kısayol): eski betiklerde 4–5 yönetici süreci ve 9.653 ms durdurma, yenide 1 node + 1 yönetici ve 2.737 ms. Port meşgul: eski sabit 5 sn, yeni 1, 2, 4 sn. Windows hizmeti (hesap, veri ACL, yönetici izni) ve gerçek kurulum sihirbazıyla yükseltme A/B'si **ölçülmedi** (bu makinede kurulum ve hizmet kurulmadı); Inno Setup derleyicisi bulunmadığından `eczam.iss` yalnızca `sunucu.kilit` dosyasının eski kurulumdan taşınmaması için değişti ve derlenmedi.


### PAKET 18: Müşteri ve ÜTS dosya akışı
- Durum: Uygulandı. Müşteri ve ÜTS CSV'si `agirIs.js` hafif salt okunur işçisinde üretilir (en çok 2 eşzamanlı iş, sıra iptali, istemci bağlantıyı kapatınca işçi sonlandırılır). İşçinin açtığı dosya yolu sunucunun kendi bağlantısından alınır; istekten yalnızca `bas`, `bit` ve `durum` geçer. Müşteri bakiyesi müşteri başına sorgu yerine tek gruplu sorguyla bulunur, satırlar akarak CSV'ye yazılır ve TC dosyaya girmez. ÜTS listesi en çok 2000 satırdır. Plan, medikal kalem sayısı `aday² < 1000 × toplam kalem` ise ürün tipinden (`idx_satis_kalemleri_ilac`), bildirildi/gerekmez listesinde işaretli kayıtlardan, aksi halde `(sube_id, tarih)` dizininden yeni → eski başlar. Tarih aralığı geniş UTC sınırıyla dizinde daraltılır, kesin yerel gün ardından denetlenir. Ürün tipinden başlayan plan tarih aralığında satışı birincil anahtarla okur. ÜTS hücrelerinde baştaki boşluk veya tırnaktan sonra gelen `= + - @`, sekme ve satır başı da metne çevrilir. Bekleyen sayısı da ürün tipinden sayılır. `export.js` pdfkit'i yalnızca PDF üretirken yükler.
- Bağımlı: 01, 04
- Dosyalar: web/server/routes/musteriler.js, web/server/routes/uts.js, web/server/agirIs.js, web/server/export.js, web/tests/hiz-butcesi.test.js
- Yapılacak: 1. Müşteri ve ÜTS CSV okumalarını bounded işçi/çıktı üretimine taşı. 2. ÜTS sorgusunda şube, ürün tipi ve tarih kısıtının planını denetle. 3. İptal, büyük dosya ve doğru karakter kaçışını doğrula.
- Ölçüt: Müşteri CSV 1.378 / 3.124,8 ms ve ÜTS CSV 2.164 / 3.089 ms → her dosya ≤4 sn, eşzamanlı auth ≤100 ms ve olay döngüsü ≤200 ms. 20 HTTP tekrar.
- Kabul testleri: web/tests/hiz-butcesi.test.js CSV satır sayısı, rol ve başlıklar; web/e2e/uts-defteri.spec.js filtre, durum ve çıktı davranışı.
- Riskler: Müşteri kişisel verisinin erişim kuralı ve CSV formül kaçışı; işçi dosya yolunu ve iptali doğrulamalı.

Paket 01 disk fikstürü (20.016 ürün, 8.002 müşteri, 180.000 kalem) ayrı sunucu sürecinde, 15 ms aralıklı `auth/me` yoklamasıyla 20'şer HTTP tekrarı ölçüldü. Olay döngüsü her tekrardan önce sıfırlanan `/api/sistem/yavas-istekler` gecikme özetinden (20 ms çözünürlük) okundu. "Medikal" satırlarında ürünlerin onda biri medikal, müşterilerin yarısında cari hareket vardır. Değerler ortanca / p95, ms. İki ölçüm aynı paylaşımlı makinede farklı arka plan yükü altında alındı; HTTP farkının bir bölümü yükten gelebilir.

| Uç | HTTP önce | HTTP sonra | auth önce | auth sonra | Olay döngüsü önce | Olay döngüsü sonra |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Müşteri CSV (807,5 KiB) | 760,7 / 1.026,0 | 232,4 / 273,5 | 708,1 / 1.009,0 | 4,4 / 10,3 | 20,2 / 945,3 | 31,7 / 34,9 |
| ÜTS CSV, standart fikstür (boş liste) | 315,3 / 364,1 | 24,3 / 29,7 | 317,9 / 365,6 | 3,5 / 5,0 | ölçülemedi* | 0,0 / 27,2 |
| ÜTS CSV, standart, 2 yıllık aralık | 431,2 / 503,2 | 25,7 / 32,9 | 437,0 / 512,0 | 3,9 / 5,1 | 0,0 / 413,9 | 0,0 / 26,2 |
| Müşteri CSV, medikal (817,3 KiB) | 872,1 / 978,6 | 291,7 / 344,6 | 818,8 / 913,9 | 6,0 / 7,6 | 28,8 / 907,5 | 31,7 / 33,7 |
| ÜTS CSV, medikal (2000 satır, 126,6 KiB) | 91,7 / 115,8 | 186,2 / 270,5 | 84,3 / 111,0 | 9,4 / 17,9 | 0,0 / 93,0 | 32,8 / 39,9 |
| ÜTS CSV, medikal, 2 yıllık aralık | 101,0 / 120,1 | 115,3 / 150,0 | 92,0 / 115,7 | 4,4 / 7,4 | 0,0 / 98,6 | 31,7 / 32,2 |

\* Kısa isteklerde gecikme histogramına örnek düşmediği için 0 görünür; önceki ÜTS satırlarında kasa engeli auth sütunundadır.

Her dosya ≤4 sn, eşzamanlı auth ≤100 ms ve olay döngüsü ≤200 ms hedefleri sağlandı. Yoğun medikal ÜTS dosyasında HTTP süresi işçi bağlantısı ve sayım sorgusu yüzünden 90–150 ms uzadı; kasa yoklaması bu sırada 84 / 111 ms'den 9 / 18 ms'ye indi. Sorgu düzeyinde (20 tekrar, aynı süreç) medikal satışı az fikstürde ÜTS listesi tarihsiz 347,8 / 615,3 → 17,3 / 21,1 ms, bildirildi listesi 382,1 / 601,0 → 0,3 / 1,3 ms oldu. Medikal oranı %10 ve %50 iken tarih planı korunur ve süre 20–110 ms aralığında kalır. Sonuçlar eski sorguyla satır satır aynıdır. `web/tests/hiz-butcesi.test.js` 20 tekrarlı bütçe, tam satır kıyası, plan, rol, başlık, kaçış ve iptal; `web/e2e/uts-defteri.spec.js` filtre, durum ve dosya çıktısını denetler. Fiziksel 4 GB/HDD cihazda ölçülmedi.


### PAKET 19: Gezinmede ayrılmış DOM düğümleri
- Durum: Uygulandı. Heap snapshot'ta ayrılmış ana sayfa panelinin tutucu zinciri `HTMLDocument → keydown dinleyicisi → escDinle kapanışı → panel` çıktı. Her ana sayfa dönüşü eski tahtayı sonraki tuş olayına kadar bellekte tutuyordu. `SayfaIsleri.belgeDinleyicisi` belge dinleyicilerini sayfa ömrüne bağlar. Sayfadan çıkınca dinleyiciler hemen kaldırılır, saklanan sayfa (taslak veya süren istek) geri gelince yeniden bağlanır. Saklı sayfadayken basılan ilk tuş artık Escape ve "/" dinleyicilerini kalıcı olarak silmez. Aynı kutuda yeniden çizimde önceki dinleyiciler bırakılır. Ölçüm 5 ekranda (ana sayfa, satış, ilaçlar, giderler, müşteriler) 200 geçiş, her 10 geçişte çift GC ve CDP `Performance.getMetrics` sayaçlarıyla yapıldı. Değerler 20 temiz bağlamın ortanca / p95 değeridir.

| Ölçüm (20 tekrar) | Önce | Sonra | Hedef |
| --- | ---: | ---: | ---: |
| CDP düğümü, başlangıç → 200. geçiş | 1.991 → 22.138,5 / 25.032,4 | 1.404 → 1.681,5 / 2.028 | — |
| Düğüm artışı, başlangıca göre | %1.096,2 / %1.434,7 | %19,7 / %44,4 | ≤%10 |
| Düğüm artışı, ilk dönüşe (10. geçiş) göre | %557,3 / %611,9 | −%10,5 / %3,5 | ≤%10 |
| JS dinleyici sayacı, 200. geçiş | 678 / 713,4 | 139 / 152,2 | — |
| Heap artışı (MiB) | 0,87 / 0,94 | 0,56 / 0,59 | ≤10 |

Ana sayfa dönüşündeki birikim giderildi. Heap ve ilk dönüşe göre düğüm hedefleri sağlandı. Soğuk başlangıca göre kalan %20–44 sınırlı ve sabit bir fazladır: satış görünümü modül düzeyindeki kısayol kapanışıyla son POS DOM'unu tutuyor (`views/satis.js`, bu paketin dosyası değil). Bu fazla geçiş sayısıyla büyümez. `web/e2e/bellek.spec.js` bütçe testi, ilk dönüşü taban alarak her 10 geçişte düğüm ve dinleyici sayısını ≤%10, heap artışını ≤10 MiB ile sınırlar. Bu test `playwright.config.js` eşleşme listesine eklendi.
- Bağımlı: 01
- Dosyalar: web/public/js/app.js, web/public/js/views/gosterge.js, web/e2e/bellek.spec.js, web/e2e/sayfa-saklama.spec.js
- Yapılacak: 1. 5 ekran ve 200 geçişte sınırlı heap snapshot ile retainer zincirini çıkar. 2. Ana sayfanın Escape ve slash dinleyicilerini sonraki klavye olayını beklemeden görünüm yaşam döngüsünde kaldır. 3. Saklı taslak ve devam eden istek senaryolarını ayrı sınayıp dinleyicileri geri yükle.
- Ölçüt: 200 geçişte CDP düğümü 2.738 → 34.099, heap 2,8 → 6,3 MiB → aynı başlangıç ekranına dönüşte düğüm artışı ≤%10, heap artışı ≤10 MiB. Her 10 geçişte GC ve dinleyici sayacı.
- Kabul testleri: web/e2e/bellek.spec.js sayfa ve dinleyici büyümesi; web/e2e/sayfa-saklama.spec.js taslağa dönüş, modal ve klavye yolu.
- Riskler: Taslak silinmesi, Escape ve slash işlevlerinin bozulması ve çalışan isteğin yanlışlıkla iptali.

### Sürüm hız kapısı düzeltmesi (açılış süresi ve panel özeti)
- Durum: Uygulandı.
- Darboğazlar ve değişiklikler:
  1. `web/server/db.js` ve `web/server/ornekVeri.js`: Tüm ilk kurulum/göç adımları tek `BEGIN IMMEDIATE ... COMMIT` işleminde toplandı; `sutunEkleGerekirse` tablo kolonlarını önbelleğe aldı; `PRAGMA user_version` (`SEMA_SURUMU = 3`; main ile birleşince kampanya/gider tabloları ile alış raporu tabloları/tetikleyicileri de `semaKur()` içinde kaldı, eski sürüm 1 veritabanları yeniden göçer) eşleştiğinde yüzlerce `CREATE ... IF NOT EXISTS`, `PRAGMA table_info`, `demoMetinleriniDuzelt` (180 `UPDATE`, büyük veritabanında ~1.086 ms) ve başlangıç verisi döngüleri atlanır. Eksik `ilac_arama_fts`, `satisOzeti.kur` ve doluysa `aktarimIzleriniTemizle` her açılışta denetlenir. `demoMetinleriniDuzelt` tek geçişli `CASE ... WHERE IN` sorgusuna indirildi.
  2. `web/server/faturaOku.js`, `web/server/bildirim.js`, `web/server/gunSonuOzeti.js`: Açılış yolunda gereksiz yüklenen `@anthropic-ai/sdk`, `openai`, `./asistan` (~1.084 ms) ve `nodemailer` (~183 ms) ilk kullanıma ertelendi (`AnthropicHata`/`OpenAIHata` tembel erişiciyle korunur).
  3. `web/server/app.js` ve `web/server/index.js`: Ana kasa/panel/fatura rotaları açılışta hazır tutulup ikincil rotalar ilk istekte yüklendi; periyodik arka plan zamanlayıcıları (`yedek`, `gunSonuOzeti`, `faturaKlasoru`, `aylikRapor`, `islemKaydi`, `kamu/its`, `kamu/medula`, `fiyatListesi`) HTTP dinleme başladıktan sonraya alındı.
  4. `web/server/partiler.js`: `partileriEsitle()` eksik partileri tek toplu `INSERT ... SELECT` ile yazar; genel parti ve stok toplamları eşitse ikinci `GROUP BY` fazlalık taraması atlanır.
  5. `web/server/routes/satislar.js`: `/api/satislar/panel-ozet` gölge yolda 14 günlük ve 12 aylık `satis_ozet_gun` okumasını tek sorguda birleştirir; `ECZAM_SATIS_OZETI !== '0'` ve açık işlem dışındayken `total_changes()` + `PRAGMA data_version` + şube/gün/saat farkı anahtarlı 60 sn önbellek kullanır (herhangi bir bağlantının yazısında anında düşer).
- Ölçümler (`ECZAM_HIZ_MUTLAK=1`, n=20, ortanca / p95 ms; önceki yerel açılış tekil profil, önceki sürüm kapısı Windows çalıştırıcısı):

| Ölçüm | Önce (Windows sürüm kapısı / yerel) | Sonra (yerel, sakin koşu) | Hedef (p95) |
| --- | ---: | ---: | ---: |
| Boş DB açılış | 2.037,0 / 3.335,0 (yerel ~2.619–2.953) | 1.099,3 / 1.261,4 | ≤ 1.500 ms |
| Büyük DB açılış | 3.529,0 / 5.547,0 (yerel ~3.429–3.560) | 774,3 / 840,3 | ≤ 2.500 ms |
| Büyük DB statik | — (yerel ~33–46) | 23,3 / 27,8 | ≤ 75 ms |
| Büyük DB parti | — (yerel ~51–63) | 79,5 / 99,5 | ≤ 100 ms |
| `db.js` tekil (büyük DB) | 1.177–1.398 | 17,4–22,2 | — |
| `/api/satislar/panel-ozet` HTTP | yerel 12,1 / 21,0 | 5,0 / 6,9 | ≤ 180 ms |
| `/api/satislar/panel-ozet` yoklama | 115,5 p95 (yerel 10,0 / 17,3) | 3,4 / 4,4 | ≤ 100 ms |

- Eklenen regresyon testleri: `web/tests/acilis-ve-panel-hiz.test.js` (`PRAGMA user_version` hızlı yolu ve eski sürüm göçü, açılışta ağır SDK yüklenmemesi, toplu `partileriEsitle`, `panel-ozet` önbellek ve satış sonrası anında tazeleme).

- main ile birleştirme sonrası ölçüm (`ECZAM_HIZ_MUTLAK=1`, n=20, ortanca / p95 ms, yerel): main tek başına boş DB 2.348,6 / 2.586,0, büyük DB 2.814,2 / 3.043,9, parti 60,2 / 122,5; birleşmiş dal boş DB 938,0 / 1.045,6, büyük DB 660,4 / 829,1, statik 19,7 / 25,0, parti 48,9 / 54,3. Yoğun makinede (çok sayıda eşzamanlı süreç) aynı dal boş DB p95 2.422 ms'ye çıkabiliyor; boş DB'de kalan süre ilk kurulumdaki 3 scrypt (~190 ms) ve ~140 ALTER'den oluşur.
- Fatura paketi 14 birleşmesi sonrası (sakin koşu): boş DB 958,5 / 1.074,1, büyük DB 666,5 / 746,6, statik 20,8 / 25,7, parti 58,8 / 73,2 ms. `tests/sema-surumu-gocu.test.js`, sürüm 2 ve sürüm kaydı olmayan veritabanında alış raporu tablo ve tetikleyicilerinin açılışta kurulduğunu doğrular.
