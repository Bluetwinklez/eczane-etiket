Bu klasördeki iki görsel ve beklenen.json, plan19/sentetik/zor görev girdilerinin kopyasıdır. Bütün adlar, kimlikler ve tutarlar sentetiktir. duz.txt ve yan.txt, bu görsellerin sunucudaki yerel OCR çıktılarıdır; hızlı regresyon testleri modeli yeniden çalıştırmaz.

web/ içinden:

```powershell
node tests/fixtures/zor-fatura/yerel-zor.js tests/fixtures/zor-fatura/zor-duz.jpg tests/fixtures/zor-fatura/zor-yan.jpg
node tests/fixtures/zor-fatura/kiyas.js --yaz
```

İkinci komut gerçek sunucu OCR'ını çalıştırır ve alan-kiyasi.json dosyasını yeniler. `--metin` seçeneği kayıtlı metinleri kullanır. Her görsel için 7 başlık + 4 × 8 kalem alanı karşılaştırılır; tamamen okunamayan satırın boş iskonto alanı başarı sayılmaz. Karşılaştırma betiği eksik alanları raporlar; çıkış kodu doğruluk eşiği değildir. Doğruluk denetimi fatura-zor.test.js içindedir.

zor-yan.jpg görselinin üst kenarı faturanın sağ bölümünü keser: fatura numarası, tarihler, toplamlar, Tutar ve PSF sütunları görüntüde yoktur. Yön yoklaması 0° için 0 yatay/31 dikey kutu, 90° için 30 yatay/0 dikey kutu bulmuş ve 90° seçmiştir; 270° de denenmiştir. Düz görselde yalnız 0° yoklanmıştır. Kadraj dışında kalan değerler tahmin edilmez.

yerel-zor.js içindeki `maske` çıktısı, bellekteki ayrıştırma metninde sentetik bilgilerin bulunup bulunmadığını gösterir; gönderilecek maskeli görselin gizlilik denetimi değildir.

Dördüncü turdaki `zor-H.txt`, iki sayfanın tek fatura olarak OCR çıktısıdır; `zor-I.txt` ve `zor-I-temiz.txt` fotoğraf/temiz görüntü çıktılarıdır. H'nin 21 ve 22. ürün adlarındaki OCR hataları aynen tutulur. I fotoğrafında toplam satırı okunmadığından boş kalır. Bedelsiz satır, AI şemasındaki gibi `miktar=0, mf=2` olarak karşılaştırılır.

`node tests/fixtures/zor-fatura/zor4-kiyas.js <sentetik kökü>` komutu görevdeki `yerel-zor.js` ve `yerel-coklu.js` betiklerini ilk dört turun 18 görselinde çalıştırır (H'nin iki sayfası tek fatura). Her `beklenen.json` için alan sonuçlarını `zor4-alan-kiyasi.json` dosyasına yazar; E'nin KDV dahil ham tutarı ve I'nin bedelsiz ham adedi, uygulamanın KDV hariç/MF sözleşmesiyle birlikte gösterilir. Eksik kalem ve okunamayan alanlar fark sayılır. Hızlı regresyon: `node --test tests/fatura-zor4.test.js`.
