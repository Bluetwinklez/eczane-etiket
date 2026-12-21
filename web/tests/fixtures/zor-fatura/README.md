Bu klasördeki iki görsel ve beklenen.json, plan19/sentetik/zor görev girdilerinin kopyasıdır. Bütün adlar, kimlikler ve tutarlar sentetiktir. duz.txt ve yan.txt, bu görsellerin sunucudaki yerel OCR çıktılarıdır; hızlı regresyon testleri modeli yeniden çalıştırmaz.

web/ içinden:

```powershell
node tests/fixtures/zor-fatura/yerel-zor.js tests/fixtures/zor-fatura/zor-duz.jpg tests/fixtures/zor-fatura/zor-yan.jpg
node tests/fixtures/zor-fatura/kiyas.js --yaz
```

İkinci komut gerçek sunucu OCR'ını çalıştırır ve alan-kiyasi.json dosyasını yeniler. `--metin` seçeneği kayıtlı metinleri kullanır. Her görsel için 7 başlık + 4 × 8 kalem alanı karşılaştırılır; tamamen okunamayan satırın boş iskonto alanı başarı sayılmaz. Karşılaştırma betiği eksik alanları raporlar; çıkış kodu doğruluk eşiği değildir. Doğruluk denetimi fatura-zor.test.js içindedir.

zor-yan.jpg görselinin üst kenarı faturanın sağ bölümünü keser: fatura numarası, tarihler, toplamlar, Tutar ve PSF sütunları görüntüde yoktur. Yön yoklaması 0° için 0 yatay/31 dikey kutu, 90° için 30 yatay/0 dikey kutu bulmuş ve 90° seçmiştir; 270° de denenmiştir. Düz görselde yalnız 0° yoklanmıştır. Kadraj dışında kalan değerler tahmin edilmez.

yerel-zor.js içindeki `maske` çıktısı, bellekteki ayrıştırma metninde sentetik bilgilerin bulunup bulunmadığını gösterir; gönderilecek maskeli görselin gizlilik denetimi değildir.
