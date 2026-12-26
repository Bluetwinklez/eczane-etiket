# Sentetik fatura kıyası

Bu klasördeki adlar, numaralar, adresler, ürünler ve fiyatlar yalnızca test için
üretilmiştir. Gerçek belge, eczane veya hasta verisi içermez; fiyat kaynağı değildir.
TC numarası yalnız sağlama algoritmasını sınamak için seçilmiştir; kimseyle
ilişkilendirilmemiştir. Telefonlar aranmaz. Ağ, veritabanı ve OCR modeli gerekmez.

`cd web` ardından `npm run kiyas` çalıştırılır. Komut, normal `npm test` ile de
bulunan `tests/fatura-kiyas.test.js` dosyasını çalıştırır. Çıktı her alan için doğru
sayısını, gözlem sayısını, yüzdeyi, tabanı ve uyuşmayan örnekleri gösterir.

## Kapsam ve beklenen değerler

| Dosya öneki | Belge / özellik |
| --- | --- |
| 01 | e-Fatura, iki kalem, %1 ve %10 KDV |
| 02 | e-Fatura, %10 iskonto, %20 KDV, son ödeme tarihi |
| 03 | e-Fatura, %1/%10/%20 KDV satırları |
| 04 | İki sayfa, nakli yekün/devreden, kuruşlu kalemler |
| 05 | e-Arşiv, ISO tarih, vergiler dahil toplam |
| 06 | e-Arşiv, art arda %10+%5 iskonto |
| 07 | e-Arşiv, peşin/vadesiz, kuruşa yuvarlanan %1 KDV |
| 08 | e-Arşiv, alt satıra kayan etiket değerleri ve parti/SKT |
| 09 | Termal depo fişi, ayrı ad/sayı satırları, tutar iskontosu |
| 10 | Termal OCR, OSF/X20/©, binlik ayırıcı boşlukları ve kenar çizgisi |
| 11 | Termal OCR, bozuk özet etiketleri/vade ve ayrı sıra numarası |
| 12 | Termal depo fişi, iki kalem ve farklı KDV oranları |

Her `.txt` dosyasının aynı adlı `.expected.json` dosyası vardır. Beklentiler
belge metnine göre elle yazılmıştır; ayrıştırıcı çıktısından üretilmez.
`items` belge sırasını korur; `tutar` iskontodan sonraki KDV hariç satır tutarıdır.
Başlıkta `kdv_haric` de iskontodan sonraki matrahtır; `toplam = kdv_haric + kdv`.
Parasal tutarlar JSON'da TL olarak saklanır; tutarlılık toplamları mevcut
`faturaMaliyet.kurus` ile tamsayı kuruş üzerinden denetlenir.

## Kayıtlı taban

`baseline.json`, `kaynak_commit` sürümünün **mevcut** başarısını kaydeder.
Altı başlık alanı 12'şer kez, kalem miktarı ve tutarı 18'er kez ölçülür.
KDV hariç toplam **10/12 (%83,33)**; kalan yedi alan **%100** düzeyindedir.
İskontolu 02 ve 06 örneklerinde ayrıştırıcı, net matrah yerine brüt mal/hizmet
toplamını döndürür. Doğru beklenti korunmuş, bu iki fark `bilinen_farklar` içinde
kaydedilmiştir. Bu çalışma ayrıştırıcıyı değiştirmez.

Her alanın oranı ayrı sınanır; bir alandaki artış başka alandaki düşüşü örtemez.
Eksik/fazla kalemler `max(beklenen, bulunan)` sayısıyla paydaya girer ve yanlış
sayılır. Kalem sırası da önemlidir. Gözlem sayısının değişmesi inceleme gerektirir.
Gürültülü tarih onarımının zamanla değişmemesi için testte saat
`referans_tarih` gününe sabitlenir.

Taban kendiliğinden yazılmaz. Küme genişletilirse doğru beklentiler bağımsız
olarak hazırlanmalı, alan sayıları/oranları gözden geçirilmeli ve taban ayrıca
incelenmelidir. Bir düzeltme başarıyı artırırsa taban yükseltilebilir; düşürmek
regresyonu gizlemek için kullanılmamalıdır. Kayıtlı farklar ilk ölçümün kaydıdır.

## Kişisel bilgi maskesi

`maske-sayfalar.json` üç sentetik sayfa düzenini tanımlar: iki sütunlu e-fatura,
etiketli kişi içeren e-arşiv ve dar termal fiş. Test bu tanımlardan kelime
kutuları ve bellekte PNG üretir; `gorselleriMaskele` işlevine `ocr` enjekte eder.
Sağlaması geçerli sentetik TC, telefon, kişi adı ve adresin her kelimesindeki
tüm özgün piksellerin silindiği; satıcı VKN, fatura no ve toplamların tüm kelime
piksellerinin korunduğu sınanır. Adın yerine yazılan genel unvan kabul edilir.
Maskelemede taban toleransı yoktur: her sayfadaki dört türün tamamı kapanmalıdır.

Bu kıyas OCR motorunun fotoğraf okuma başarısını ölçmez. Gerçek fotoğraf, gerçek
belge ve cihaz, yazıcı, telefon, Medula, İTS, ÖKC ve SMS doğrulanmadı.

## Küçültülmüş ve bulanık sürümler

`bozuk/` klasörü, sentetik `zor-fatura/zor-duz.jpg` görselinin bilerek bozulmuş
sürümlerini ölçer. Görseller saklanmaz; `bozuk/uret.js` bellekte üretir ve
`node tests/fixtures/fatura-kiyas/bozuk/uret.js` sunucudaki yerel OCR ile okuyup
`.txt` dosyalarını yazar. `tests/fatura-kiyas-bozuk.test.js` modeli çalıştırmaz:
kayıtlı metinleri ayrıştırır ve `bozuk/baseline.json` ile karşılaştırır. Tabanda
doğru olan hiçbir alan yanlışa dönemez.

| Sürüm | Doğru alan (39 alanda) | Yükleme öncesi uyarı |
| --- | --- | --- |
| özgün (1068×1000) | 39 | yok |
| kucuk-70 (748×700) | 15 | küçük |
| kucuk-50 (534×500) | 14 | küçük |
| bulanik-1 (kutu yarıçapı 1) | 23 | yok |
| bulanik-2 (kutu yarıçapı 2) | 4 | bulanık |

Hafif bulanıklıkta (bulanik-1 düzeyi) "biraz bulanık" uyarısı verilebilir; taban testi
yalnız kesin bulanıklık ve çözünürlük kodlarını karşılaştırır. Bu tablo yalnız ayrıştırmadaki düşüşü
yakalar; OCR modeli ya da ön işlemesi değişirse `.txt` dosyaları yeniden
üretilip karşılaştırılmalıdır.
